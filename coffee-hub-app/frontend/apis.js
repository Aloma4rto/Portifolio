"use strict";
/* =====================================================================
   Coffee Hub — APIs públicas sem chave secreta.
   - Pwned Passwords: só o prefixo de 5 caracteres do SHA-1 sai do
     navegador; a comparação do sufixo é local.
   - IBGE Localidades: UF e municípios.
   - BrasilAPI: feriados nacionais.
   - Open-Meteo: geocoding da cidade escolhida + clima atual.
   Este arquivo não guarda senha, hash completo nem coordenada precisa.
   ===================================================================== */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.CoffeeHubApis = api;
})(typeof window !== "undefined" ? window : typeof globalThis !== "undefined" ? globalThis : null,
function () {
  var PWNED_RANGE_URL = "https://api.pwnedpasswords.com/range/";
  var IBGE_LOCALIDADES_URL = "https://servicodados.ibge.gov.br/api/v1/localidades";
  var BRASILAPI_FERIADOS_URL = "https://brasilapi.com.br/api/feriados/v1/";
  var OPEN_METEO_GEOCODING_URL = "https://geocoding-api.open-meteo.com/v1/search";
  var OPEN_METEO_FORECAST_URL = "https://api.open-meteo.com/v1/forecast";

  var DEFAULT_TIMEOUT_MS = 6000;
  var PWNED_TIMEOUT_MS = 3500;

  function apiError(message, code) {
    var err = new Error(message);
    err.code = code || "api_error";
    return err;
  }

  function fetchWithTimeout(url, options, timeoutMs, fetchImpl) {
    var doFetch = fetchImpl || (typeof fetch !== "undefined" ? fetch : null);
    if (!doFetch) return Promise.reject(apiError("Fetch indisponível.", "fetch_unavailable"));
    var opts = {};
    options = options || {};
    Object.keys(options).forEach(function (key) { opts[key] = options[key]; });
    var timeout = Number(timeoutMs) > 0 ? Number(timeoutMs) : DEFAULT_TIMEOUT_MS;
    var controller = null;
    var timer = null;
    if (typeof AbortController !== "undefined" && !opts.signal) {
      controller = new AbortController();
      opts.signal = controller.signal;
    }
    var timeoutPromise = new Promise(function (_, reject) {
      timer = setTimeout(function () {
        if (controller) {
          try { controller.abort(); } catch (e) { /* segue para o timeout */ }
        }
        reject(apiError("A consulta demorou demais.", "timeout"));
      }, timeout);
    });
    return Promise.race([doFetch(url, opts), timeoutPromise]).then(function (res) {
      clearTimeout(timer);
      return res;
    }, function (err) {
      clearTimeout(timer);
      if (err && err.name === "AbortError") {
        throw apiError("A consulta demorou demais.", "timeout");
      }
      throw err;
    });
  }

  async function fetchJson(url, options, timeoutMs, fetchImpl) {
    var res = await fetchWithTimeout(url, options, timeoutMs, fetchImpl);
    if (!res || !res.ok) {
      throw apiError("A API respondeu com erro.", "http_" + (res && res.status ? res.status : "unknown"));
    }
    return res.json();
  }

  async function fetchText(url, options, timeoutMs, fetchImpl) {
    var res = await fetchWithTimeout(url, options, timeoutMs, fetchImpl);
    if (!res || !res.ok) {
      throw apiError("A API respondeu com erro.", "http_" + (res && res.status ? res.status : "unknown"));
    }
    return res.text();
  }

  /* ---------- Cache local com TTL ---------- */
  function readCachedValue(storage, key, ttlMs, nowMs) {
    if (!storage || typeof storage.get !== "function") return null;
    var entry = storage.get(key, null);
    if (!entry || typeof entry !== "object") return null;
    var savedAt = Number(entry.savedAt);
    var now = Number(nowMs == null ? Date.now() : nowMs);
    if (!isFinite(savedAt) || !isFinite(now) || savedAt > now) return null;
    if (Number(ttlMs) >= 0 && now - savedAt > Number(ttlMs)) return null;
    return Object.prototype.hasOwnProperty.call(entry, "value") ? entry.value : null;
  }

  function writeCachedValue(storage, key, value, nowMs) {
    if (!storage || typeof storage.set !== "function") return false;
    storage.set(key, {
      savedAt: Number(nowMs == null ? Date.now() : nowMs),
      value: value
    });
    return true;
  }

  /* ---------- Pwned Passwords ---------- */
  function parsePwnedRange(text, suffix) {
    var wanted = String(suffix || "").toUpperCase();
    if (!/^[0-9A-F]{35}$/.test(wanted)) return 0;
    var lines = String(text || "").split(/\r?\n/);
    for (var i = 0; i < lines.length; i++) {
      var match = lines[i].trim().match(/^([0-9A-F]{35}):(\d+)$/i);
      if (!match) continue;
      if (match[1].toUpperCase() === wanted) {
        var count = Number(match[2]);
        return isFinite(count) && count > 0 ? count : 0;
      }
    }
    return 0;
  }

  async function sha1Hex(password, cryptoImpl) {
    var cryptoObj = cryptoImpl ||
      (typeof crypto !== "undefined" ? crypto : null);
    if (!cryptoObj || !cryptoObj.subtle || typeof TextEncoder === "undefined") {
      throw apiError("WebCrypto indisponível.", "crypto_unavailable");
    }
    var bytes = new TextEncoder().encode(String(password == null ? "" : password));
    var digest = await cryptoObj.subtle.digest("SHA-1", bytes);
    return Array.prototype.map.call(new Uint8Array(digest), function (byte) {
      return ("0" + byte.toString(16)).slice(-2);
    }).join("").toUpperCase();
  }

  async function checkPwnedPassword(password, deps) {
    deps = deps || {};
    try {
      var hash = await sha1Hex(password, deps.cryptoImpl);
      var prefix = hash.slice(0, 5);
      var suffix = hash.slice(5);
      hash = "";
      var text = await fetchText(PWNED_RANGE_URL + prefix, {
        method: "GET",
        headers: { "Add-Padding": "true" },
        credentials: "omit",
        referrerPolicy: "no-referrer"
      }, deps.timeoutMs || PWNED_TIMEOUT_MS, deps.fetchImpl);
      return parsePwnedRange(text, suffix) > 0
        ? { status: "pwned" }
        : { status: "clear" };
    } catch (err) {
      return {
        status: "unavailable",
        reason: err && err.code ? String(err.code) : "network"
      };
    }
  }

  /* ---------- Validação das respostas ---------- */
  function cleanText(value, maxLength) {
    var text = String(value == null ? "" : value).trim().replace(/\s+/g, " ");
    return text.slice(0, maxLength || 120);
  }

  function normalizePlace(value) {
    var text = cleanText(value, 160).toLowerCase();
    if (text.normalize) text = text.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    return text.replace(/[^a-z0-9]+/g, " ").trim();
  }

  function validateStates(data) {
    if (!Array.isArray(data)) throw apiError("Lista de estados inválida.", "invalid_states");
    var states = data.map(function (item) {
      if (!item || typeof item !== "object") return null;
      var id = Number(item.id);
      var sigla = cleanText(item.sigla, 2).toUpperCase();
      var nome = cleanText(item.nome, 80);
      if (!isFinite(id) || !/^[A-Z]{2}$/.test(sigla) || !nome) return null;
      return { id: id, sigla: sigla, nome: nome };
    }).filter(Boolean);
    if (!states.length) throw apiError("Lista de estados vazia.", "invalid_states");
    return states.sort(function (a, b) { return a.nome.localeCompare(b.nome, "pt-BR"); });
  }

  function validateCities(data) {
    if (!Array.isArray(data)) throw apiError("Lista de cidades inválida.", "invalid_cities");
    var cities = data.map(function (item) {
      if (!item || typeof item !== "object") return null;
      var id = Number(item.id);
      var nome = cleanText(item.nome, 100);
      if (!isFinite(id) || !nome) return null;
      return { id: id, nome: nome };
    }).filter(Boolean);
    if (!cities.length) throw apiError("Lista de cidades vazia.", "invalid_cities");
    return cities.sort(function (a, b) { return a.nome.localeCompare(b.nome, "pt-BR"); });
  }

  function validateHolidays(data) {
    if (!Array.isArray(data)) throw apiError("Lista de feriados inválida.", "invalid_holidays");
    return data.map(function (item) {
      if (!item || typeof item !== "object") return null;
      var date = cleanText(item.date, 10);
      var name = cleanText(item.name, 120);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !name) return null;
      return { date: date, name: name, type: cleanText(item.type, 40) };
    }).filter(Boolean);
  }

  function validateWeather(data) {
    var current = data && typeof data === "object" ? data.current : null;
    if (!current || typeof current !== "object") {
      throw apiError("Clima inválido.", "invalid_weather");
    }
    var temperature = Number(current.temperature_2m);
    var apparent = Number(current.apparent_temperature);
    var weatherCode = Number(current.weather_code);
    var isDay = Number(current.is_day);
    if (!isFinite(temperature) || temperature < -60 || temperature > 60 ||
        !isFinite(apparent) || apparent < -60 || apparent > 70 ||
        !isFinite(weatherCode) || Math.floor(weatherCode) !== weatherCode ||
        weatherCode < 0 || weatherCode > 99 ||
        (isDay !== 0 && isDay !== 1)) {
      throw apiError("Clima inválido.", "invalid_weather");
    }
    return {
      temperature: temperature,
      apparentTemperature: apparent,
      weatherCode: weatherCode,
      isDay: isDay === 1,
      observedAt: cleanText(current.time, 40)
    };
  }

  function chooseGeocodingResult(data, cityName, stateName) {
    var results = data && Array.isArray(data.results) ? data.results : [];
    var wantedCity = normalizePlace(cityName);
    var wantedState = normalizePlace(stateName);
    var candidates = results.map(function (item) {
      if (!item || typeof item !== "object") return null;
      var latitude = Number(item.latitude);
      var longitude = Number(item.longitude);
      var name = cleanText(item.name, 100);
      var admin1 = cleanText(item.admin1, 100);
      var countryCode = cleanText(item.country_code, 2).toUpperCase();
      if (!name || countryCode !== "BR" ||
          !isFinite(latitude) || latitude < -90 || latitude > 90 ||
          !isFinite(longitude) || longitude < -180 || longitude > 180) return null;
      return {
        name: name,
        admin1: admin1,
        countryCode: countryCode,
        latitude: latitude,
        longitude: longitude,
        population: Number(item.population) || 0
      };
    }).filter(Boolean).filter(function (item) {
      return normalizePlace(item.name) === wantedCity;
    });
    if (!candidates.length) return null;
    var sameState = candidates.filter(function (item) {
      return wantedState && normalizePlace(item.admin1) === wantedState;
    });
    var pool = sameState.length ? sameState : candidates;
    if (!sameState.length && pool.length !== 1) return null;
    return pool.sort(function (a, b) { return b.population - a.population; })[0];
  }

  /* ---------- Clima, feriado e sugestão ---------- */
  function weatherLabel(code, isDay) {
    var labels = {
      0: isDay ? "céu limpo" : "noite limpa",
      1: "predominantemente limpo",
      2: "parcialmente nublado",
      3: "nublado",
      45: "neblina",
      48: "neblina",
      51: "garoa leve",
      53: "garoa",
      55: "garoa forte",
      56: "garoa gelada",
      57: "garoa gelada",
      61: "chuva leve",
      63: "chuva",
      65: "chuva forte",
      66: "chuva gelada",
      67: "chuva gelada",
      71: "neve leve",
      73: "neve",
      75: "neve forte",
      77: "grãos de neve",
      80: "pancadas leves",
      81: "pancadas de chuva",
      82: "pancadas fortes",
      85: "pancadas de neve",
      86: "pancadas de neve",
      95: "trovoada",
      96: "trovoada com granizo",
      99: "trovoada com granizo"
    };
    return labels[Number(code)] || "tempo variável";
  }

  function isWetWeather(code) {
    return [45, 48, 51, 53, 55, 56, 57, 61, 63, 65, 66, 67,
      71, 73, 75, 77, 80, 81, 82, 85, 86, 95, 96, 99].indexOf(Number(code)) !== -1;
  }

  function localIsoDate(date) {
    var d = date instanceof Date ? date : new Date(date);
    if (isNaN(d.getTime())) return "";
    return d.getFullYear() + "-" +
      ("0" + (d.getMonth() + 1)).slice(-2) + "-" +
      ("0" + d.getDate()).slice(-2);
  }

  function holidayContext(holidays, date) {
    if (!Array.isArray(holidays)) return null;
    var base = date instanceof Date ? new Date(date.getTime()) : new Date(date);
    if (isNaN(base.getTime())) return null;
    var today = localIsoDate(base);
    var tomorrowDate = new Date(base.getFullYear(), base.getMonth(), base.getDate() + 1);
    var tomorrow = localIsoDate(tomorrowDate);
    var foundToday = null;
    var foundTomorrow = null;
    holidays.forEach(function (holiday) {
      if (!holiday) return;
      if (holiday.date === today) foundToday = holiday;
      if (holiday.date === tomorrow) foundTomorrow = holiday;
    });
    if (foundToday) return { when: "today", name: foundToday.name, date: foundToday.date };
    if (foundTomorrow) return { when: "tomorrow", name: foundTomorrow.name, date: foundTomorrow.date };
    return null;
  }

  function seasonForDate(date) {
    var d = date instanceof Date ? date : new Date(date);
    if (isNaN(d.getTime())) return "";
    var month = d.getMonth() + 1;
    if (month === 12 || month <= 3) return "verão";
    if (month <= 6) return "outono";
    if (month <= 9) return "inverno";
    return "primavera";
  }

  var OFFICIAL_SUGGESTIONS = {
    "cold-brew": "Cold brew",
    "v60": "V60 coado",
    "cappuccino": "Cappuccino",
    "latte": "Café latte",
    "prensa": "Prensa francesa",
    "moka": "Cafeteira italiana (moka)",
    "espresso": "Espresso clássico"
  };

  function coffeeSuggestion(input) {
    input = input || {};
    var temperature = Number(input.temperature);
    var apparent = Number(input.apparentTemperature);
    var feelsLike = isFinite(apparent) ? apparent : temperature;
    var code = Number(input.weatherCode);
    var isDay = input.isDay !== false;
    var date = input.date instanceof Date ? input.date : new Date(input.date || Date.now());
    var holiday = input.holiday || null;
    var slug;
    var phrase;

    if (isWetWeather(code)) {
      if (feelsLike >= 27) {
        slug = "cold-brew";
        phrase = "Chuva com calor pede um cold brew bem gelado, sem pressa e sem esquentar a cozinha.";
      } else if (feelsLike <= 18) {
        slug = "cappuccino";
        phrase = "Tempo fechado e fresco combina com cappuccino cremoso, daqueles de segurar a xícara com as duas mãos.";
      } else {
        slug = "prensa";
        phrase = "Com o tempo assim, a prensa francesa entrega um café encorpado para acompanhar a janela.";
      }
    } else if (feelsLike >= 27) {
      slug = "cold-brew";
      phrase = "Calor de verdade: cold brew gelado, doce e refrescante, é a escolha do balcão hoje.";
    } else if (feelsLike >= 23) {
      slug = "v60";
      phrase = "Clima ameno para um V60 limpo e aromático, sem pesar no dia.";
    } else if (feelsLike >= 19) {
      slug = isDay ? "v60" : "prensa";
      phrase = isDay
        ? "Temperatura gostosa para coar um V60 e prestar atenção no aroma."
        : "Noite amena pede prensa francesa, encorpada e sem cerimônia.";
    } else if (feelsLike >= 15) {
      slug = "latte";
      phrase = "Um café latte macio combina com esse frescor e com uma pausa um pouco mais longa.";
    } else {
      slug = "cappuccino";
      phrase = "Frio assim pede cappuccino bem quente, com leite cremoso e canela se você gostar.";
    }

    var holidayPhrase = "";
    if (holiday && holiday.name) {
      holidayPhrase = holiday.when === "tomorrow"
        ? "Amanhã é " + holiday.name + ": já separa a xícara boa."
        : "Hoje é " + holiday.name + ": café sem pressa, do jeito que feriado pede.";
    }

    return {
      slug: slug,
      title: OFFICIAL_SUGGESTIONS[slug],
      phrase: phrase,
      holidayPhrase: holidayPhrase,
      season: seasonForDate(date)
    };
  }

  /* ---------- Chamadas públicas ---------- */
  function fetchStates(deps) {
    deps = deps || {};
    return fetchJson(IBGE_LOCALIDADES_URL + "/estados?orderBy=nome", {
      credentials: "omit",
      referrerPolicy: "no-referrer"
    }, deps.timeoutMs, deps.fetchImpl).then(validateStates);
  }

  function fetchCities(uf, deps) {
    deps = deps || {};
    var safeUf = cleanText(uf, 2).toUpperCase();
    if (!/^[A-Z]{2}$/.test(safeUf)) {
      return Promise.reject(apiError("UF inválida.", "invalid_uf"));
    }
    return fetchJson(IBGE_LOCALIDADES_URL + "/estados/" +
      encodeURIComponent(safeUf) + "/municipios?orderBy=nome", {
      credentials: "omit",
      referrerPolicy: "no-referrer"
    }, deps.timeoutMs, deps.fetchImpl).then(validateCities);
  }

  function fetchHolidays(year, deps) {
    deps = deps || {};
    var safeYear = Number(year);
    if (!isFinite(safeYear) || safeYear < 2000 || safeYear > 2100) {
      return Promise.reject(apiError("Ano inválido.", "invalid_year"));
    }
    return fetchJson(BRASILAPI_FERIADOS_URL + Math.floor(safeYear), {
      credentials: "omit",
      referrerPolicy: "no-referrer"
    }, deps.timeoutMs, deps.fetchImpl).then(validateHolidays);
  }

  async function fetchWeatherForCity(cityName, stateName, deps) {
    deps = deps || {};
    var city = cleanText(cityName, 100);
    var state = cleanText(stateName, 100);
    if (!city) throw apiError("Cidade não informada.", "invalid_city");
    var geocodingUrl = OPEN_METEO_GEOCODING_URL +
      "?name=" + encodeURIComponent(city) +
      "&count=20&language=pt&format=json";
    var geocoding = await fetchJson(geocodingUrl, {
      credentials: "omit",
      referrerPolicy: "no-referrer"
    }, deps.timeoutMs, deps.fetchImpl);
    var place = chooseGeocodingResult(geocoding, city, state);
    if (!place) {
      throw apiError("Não consegui localizar essa cidade com segurança.", "city_not_found");
    }
    var forecastUrl = OPEN_METEO_FORECAST_URL +
      "?latitude=" + encodeURIComponent(place.latitude) +
      "&longitude=" + encodeURIComponent(place.longitude) +
      "&current=temperature_2m,apparent_temperature,weather_code,is_day" +
      "&timezone=auto";
    var forecast = await fetchJson(forecastUrl, {
      credentials: "omit",
      referrerPolicy: "no-referrer"
    }, deps.timeoutMs, deps.fetchImpl);
    return {
      city: place.name,
      stateName: place.admin1,
      weather: validateWeather(forecast)
    };
  }

  return {
    checkPwnedPassword: checkPwnedPassword,
    parsePwnedRange: parsePwnedRange,
    readCachedValue: readCachedValue,
    writeCachedValue: writeCachedValue,
    validateStates: validateStates,
    validateCities: validateCities,
    validateHolidays: validateHolidays,
    validateWeather: validateWeather,
    chooseGeocodingResult: chooseGeocodingResult,
    weatherLabel: weatherLabel,
    holidayContext: holidayContext,
    seasonForDate: seasonForDate,
    coffeeSuggestion: coffeeSuggestion,
    fetchStates: fetchStates,
    fetchCities: fetchCities,
    fetchHolidays: fetchHolidays,
    fetchWeatherForCity: fetchWeatherForCity,
    _fetchJson: fetchJson,
    _fetchText: fetchText
  };
});
