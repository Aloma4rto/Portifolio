"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const apis = require("../frontend/apis.js");

function memoryStore() {
  const values = {};
  return {
    get(key, fallback) {
      return Object.prototype.hasOwnProperty.call(values, key) ? values[key] : fallback;
    },
    set(key, value) { values[key] = value; }
  };
}

test("parser do Pwned Passwords ignora padding com contagem zero", () => {
  const suffix = "A".repeat(35);
  assert.equal(apis.parsePwnedRange(`${suffix}:0\n${"B".repeat(35)}:12`, suffix), 0);
  assert.equal(apis.parsePwnedRange(`${suffix}:42`, suffix), 42);
  assert.equal(apis.parsePwnedRange("linha inválida", suffix), 0);
});

test("Pwned Passwords envia só prefixo e compara localmente", async () => {
  const hash = "ABCDE" + "F".repeat(35);
  const bytes = new Uint8Array(20);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hash.slice(i * 2, i * 2 + 2), 16);
  }
  let requestedUrl = "";
  let requestedOptions = null;
  const result = await apis.checkPwnedPassword("senha-de-teste", {
    cryptoImpl: { subtle: { digest: async () => bytes.buffer } },
    fetchImpl: async (url, options) => {
      requestedUrl = url;
      requestedOptions = options;
      return {
        ok: true,
        status: 200,
        text: async () => `${"F".repeat(35)}:7\n${"0".repeat(35)}:0`
      };
    }
  });
  assert.deepEqual(result, { status: "pwned" });
  assert.equal(requestedUrl, "https://api.pwnedpasswords.com/range/ABCDE");
  assert.equal(requestedOptions.headers["Add-Padding"], "true");
  assert.equal(requestedUrl.includes("senha-de-teste"), false);
});

test("falha do Pwned Passwords vira unavailable para fail-open controlado", async () => {
  const result = await apis.checkPwnedPassword("outra-senha", {
    fetchImpl: async () => { throw new Error("offline"); }
  });
  assert.equal(result.status, "unavailable");
});

test("cache respeita TTL e rejeita entrada do futuro", () => {
  const store = memoryStore();
  apis.writeCachedValue(store, "clima", { ok: true }, 1000);
  assert.deepEqual(apis.readCachedValue(store, "clima", 500, 1400), { ok: true });
  assert.equal(apis.readCachedValue(store, "clima", 500, 1501), null);
  assert.equal(apis.readCachedValue(store, "clima", 500, 900), null);
});

test("geocoding escolhe cidade brasileira no estado certo e rejeita ambiguidade", () => {
  const data = {
    results: [
      { name: "Santa Rita", admin1: "Paraíba", country_code: "BR", latitude: -7.1, longitude: -34.9, population: 100 },
      { name: "Santa Rita", admin1: "Maranhão", country_code: "BR", latitude: -3.0, longitude: -44.3, population: 200 },
      { name: "Santa Rita", admin1: "Paraíba", country_code: "US", latitude: 1, longitude: 2, population: 999 }
    ]
  };
  assert.equal(apis.chooseGeocodingResult(data, "Santa Rita", "Maranhão").admin1, "Maranhão");
  assert.equal(apis.chooseGeocodingResult(data, "Santa Rita", "São Paulo"), null);
  assert.equal(apis.chooseGeocodingResult(data, "Cidade Inexistente", "São Paulo"), null);
});

test("sugestão por clima é determinística e usa receita oficial existente", () => {
  assert.equal(apis.coffeeSuggestion({
    temperature: 31, apparentTemperature: 34, weatherCode: 0, isDay: true,
    date: new Date(2026, 0, 15)
  }).slug, "cold-brew");
  assert.equal(apis.coffeeSuggestion({
    temperature: 14, apparentTemperature: 13, weatherCode: 61, isDay: true,
    date: new Date(2026, 6, 15)
  }).slug, "cappuccino");
  assert.equal(apis.coffeeSuggestion({
    temperature: 21, apparentTemperature: 21, weatherCode: 2, isDay: true,
    date: new Date(2026, 3, 15)
  }).slug, "v60");
});

test("feriado de hoje e amanhã, inclusive virada de ano", () => {
  const holidays = [
    { date: "2026-12-31", name: "Véspera de Ano-Novo", type: "national" },
    { date: "2027-01-01", name: "Confraternização Universal", type: "national" }
  ];
  assert.equal(
    apis.holidayContext(holidays, new Date(2026, 11, 31)).when,
    "today"
  );
  assert.equal(
    apis.holidayContext([holidays[1]], new Date(2026, 11, 31)).when,
    "tomorrow"
  );
  const suggestion = apis.coffeeSuggestion({
    temperature: 25, apparentTemperature: 25, weatherCode: 0, isDay: true,
    date: new Date(2026, 11, 31),
    holiday: apis.holidayContext(holidays, new Date(2026, 11, 31))
  });
  assert.match(suggestion.holidayPhrase, /Hoje é Véspera/);
});

test("validadores rejeitam respostas fora do contrato", () => {
  assert.throws(() => apis.validateStates([{ id: 1, sigla: "S", nome: "Errado" }]));
  assert.throws(() => apis.validateCities([{ id: "x", nome: "" }]));
  assert.throws(() => apis.validateWeather({
    current: { temperature_2m: 999, apparent_temperature: 20, weather_code: 0, is_day: 1 }
  }));
  assert.deepEqual(apis.validateHolidays([
    { date: "2027-01-01", name: "Confraternização Universal", type: "national" },
    { date: "inválida", name: "Ignorar" }
  ]).length, 1);
});

test("clima busca geocoding e forecast sem devolver coordenadas", async () => {
  const urls = [];
  const result = await apis.fetchWeatherForCity("Itapetininga", "São Paulo", {
    fetchImpl: async (url) => {
      urls.push(url);
      if (url.includes("geocoding-api")) {
        return {
          ok: true, status: 200,
          json: async () => ({ results: [{
            name: "Itapetininga", admin1: "São Paulo", country_code: "BR",
            latitude: -23.588, longitude: -48.05, population: 160000
          }] })
        };
      }
      return {
        ok: true, status: 200,
        json: async () => ({ current: {
          time: "2026-12-31T10:00", temperature_2m: 27.5,
          apparent_temperature: 29, weather_code: 1, is_day: 1
        } })
      };
    }
  });
  assert.equal(urls.length, 2);
  assert.equal(result.city, "Itapetininga");
  assert.equal(result.weather.temperature, 27.5);
  assert.equal(Object.prototype.hasOwnProperty.call(result, "latitude"), false);
  assert.equal(Object.prototype.hasOwnProperty.call(result, "longitude"), false);
});

test("fetch com timeout não trava a interface", async () => {
  await assert.rejects(
    apis._fetchJson("https://example.invalid", {}, 5, () => new Promise(() => {})),
    (err) => err && err.code === "timeout"
  );
});
