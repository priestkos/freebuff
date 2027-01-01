// After Dark shared helpers: visitor record, sky facts, live weather, motion setting,
// and the small kit the scenes use (canvas maths, sound, toasts, weather button, service worker).
// Every page loads this file before its own script.
window.AfterDark = (() => {
  const KEY = 'afterdark.visitor.v1', WKEY = 'afterdark.weather.v1', RKEY = 'afterdark.reduceMotion.v1';
  const SKEY = 'afterdark.sound.v1', FKEY = 'afterdark.follow.v1', PKEY = 'afterdark.place.v1';
  const SUNKEY = 'afterdark.sun.v1';

  try { localStorage.removeItem(PKEY); } catch (e) { /* ignore */ }

  function read(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }
  function write(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* private mode */ } }

  /** Raw coordinates stay in memory for the session only (never persisted). */
  let memPlace = null;

  // ---------- visitor record (shared by all scenes) ----------
  function state() {
    const s = read(KEY);
    if (!s || typeof s !== 'object') return { nights: [], scenes: {}, badges: [] };
    if (!Array.isArray(s.nights)) s.nights = [];
    if (!s.scenes || typeof s.scenes !== 'object') s.scenes = {};
    if (!Array.isArray(s.badges)) s.badges = [];
    return s;
  }
  function dayKey(d) {
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  // Count a visit. Returns the record and the list of badges earned on this visit.
  function visit(scene) {
    const s = state();
    const earned = [];
    const key = dayKey(new Date());
    if (!s.nights.includes(key)) s.nights.push(key);
    if (s.nights.length > 180) s.nights = s.nights.slice(-180);
    s.scenes[scene] = (typeof s.scenes[scene] === 'number' ? s.scenes[scene] : 0) + 1;
    if (!s.badges.includes(scene)) { s.badges.push(scene); earned.push(scene); }
    if (s.scenes.pond && s.scenes.rain && s.scenes.snow && !s.badges.includes('explorer')) {
      s.badges.push('explorer');
      earned.push('explorer');
    }
    write(KEY, s);
    return { rec: s, earned };
  }

  // ---------- reduce motion setting ----------
  function reduceMotion() {
    const v = localStorage.getItem(RKEY);
    if (v === '1') return true;
    if (v === '0') return false;
    return !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
  }
  function setReduceMotion(v) {
    try { localStorage.setItem(RKEY, v ? '1' : '0'); } catch (e) { /* ignore */ }
  }

  // ---------- small time helpers ----------
  function clockStr(h) {
    const hh = Math.floor(h), mm = Math.floor((h - hh) * 60);
    return String(hh).padStart(2, '0') + ':' + String(mm).padStart(2, '0');
  }
  function hourNow() {
    const d = new Date();
    return d.getHours() + d.getMinutes() / 60 + d.getSeconds() / 3600;
  }
  const SEASONS = ['winter', 'winter', 'spring', 'spring', 'spring', 'summer', 'summer', 'summer', 'autumn', 'autumn', 'autumn', 'winter'];
  function season(date) { return SEASONS[date.getMonth()]; }
  // ---------- shared sound choice and volume ----------
  function soundPref() {
    const s = read(SKEY);
    return { on: !!(s && s.on === true), vol: s && typeof s.vol === 'number' ? Math.max(0, Math.min(1, s.vol)) : 0.8 };
  }
  function setSoundPref(patch) {
    const s = soundPref();
    if (patch && typeof patch.on === 'boolean') s.on = patch.on;
    if (patch && typeof patch.vol === 'number') s.vol = Math.max(0, Math.min(1, patch.vol));
    write(SKEY, s);
    return s;
  }
  // Follow the weather near the user: refresh on each visit, no button press.
  function followWeather() { try { return localStorage.getItem(FKEY) === '1'; } catch (e) { return false; } }
  function setFollowWeather(v) { try { localStorage.setItem(FKEY, v ? '1' : '0'); } catch (e) { /* ignore */ } }

  // ---------- place and real sun times ----------
  function place() {
    return memPlace && typeof memPlace.lat === 'number' && typeof memPlace.lon === 'number' ? memPlace : null;
  }
  function computeSunTimes(d, lat, lon) {
    const rad = Math.PI / 180;
    const doy = Math.floor((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(d.getFullYear(), 0, 1)) / 86400000) + 1;
    const decl = -23.44 * Math.cos(rad * (360 / 365) * (doy + 10));
    const clampLat = Math.max(-60, Math.min(60, lat));
    const cosH = -Math.tan(clampLat * rad) * Math.tan(decl * rad);
    const noon = 12 - lon / 15 + (-d.getTimezoneOffset() / 60);
    if (cosH <= -1) return { rise: 0, set: 24, real: true };
    if (cosH >= 1) return { rise: 12, set: 12, real: true };
    const half = Math.acos(cosH) / rad / 15;
    const rise = (noon - half + 24) % 24, set = (noon + half) % 24;
    if (!(rise < set)) return { rise: 5.9, set: 19.0, real: false };
    return { rise, set, real: true };
  }
  // Updates in-memory coordinates and caches today's sunrise/sunset (no lat/lon on disk).
  function setPlace(lat, lon) {
    memPlace = { lat, lon };
    const d = new Date();
    const st = computeSunTimes(d, lat, lon);
    write(SUNKEY, { day: dayKey(d), rise: st.rise, set: st.set, real: st.real });
  }
  // Sunrise and sunset for the user's place, in local clock hours. Without a place, use cache or default.
  function sunTimes(date) {
    const d = date || new Date();
    const p = place();
    if (p) return computeSunTimes(d, p.lat, p.lon);
    const cached = read(SUNKEY);
    const dk = dayKey(d);
    if (cached && cached.day === dk && typeof cached.rise === 'number' && typeof cached.set === 'number') {
      return { rise: cached.rise, set: cached.set, real: !!cached.real };
    }
    return { rise: 5.9, set: 19.0, real: false };
  }
  // 1 at night, 0 in daylight. Dawn and dusk follow the real sun times.
  function nightK(h) {
    const s = sunTimes();
    const d0 = s.rise - 1.2, d1 = s.rise + 0.3, e0 = s.set - 0.35, e1 = s.set + 1.2;
    if (h < d0 || h > e1) return 1;
    if (h < d1) return 1 - (h - d0) / (d1 - d0);
    if (h < e0) return 0;
    return (h - e0) / (e1 - e0);
  }

  // ---------- moon phase (real phase for today) ----------
  const SYNODIC = 29.530588853, REF_NEW = Date.UTC(2000, 0, 6, 18, 14);
  function moonPhase(date) {
    const days = (date.getTime() - REF_NEW) / 86400000;
    const p = ((days / SYNODIC) % 1 + 1) % 1;
    const illum = (1 - Math.cos(2 * Math.PI * p)) / 2;
    let name;
    if (p < 0.03 || p > 0.97) name = 'New moon';
    else if (p < 0.22) name = 'Waxing crescent';
    else if (p < 0.28) name = 'First quarter';
    else if (p < 0.47) name = 'Waxing gibbous';
    else if (p < 0.53) name = 'Full moon';
    else if (p < 0.72) name = 'Waning gibbous';
    else if (p < 0.78) name = 'Last quarter';
    else name = 'Waning crescent';
    return { phase: p, illum, name };
  }
  // Draw the dark disc and the sunlit part of the moon. The caller sets the clip.
  function moonDisc(ctx, moon, mx, my, mr, a) {
    if (moon.illum < 0.02) return; // new moon: the sky stays dark
    const p = moon.phase, wax = p < 0.5, side = wax ? 1 : -1, c = Math.cos(p * Math.PI * 2);
    ctx.fillStyle = 'rgba(8, 26, 40, ' + (0.5 * a) + ')';
    ctx.beginPath(); ctx.arc(mx, my, mr, 0, Math.PI * 2); ctx.fill();
    // the lit part: a polygon between the terminator line and the bright edge
    const steps = 16;
    ctx.beginPath();
    for (let i = 0; i <= steps; i++) {
      const y = -mr + (2 * mr * i) / steps, sq = Math.sqrt(Math.max(0, mr * mr - y * y));
      const x = (wax ? c : -c) * sq;
      if (i === 0) ctx.moveTo(mx + x, my + y); else ctx.lineTo(mx + x, my + y);
    }
    for (let i = steps; i >= 0; i--) {
      const y = -mr + (2 * mr * i) / steps, sq = Math.sqrt(Math.max(0, mr * mr - y * y));
      ctx.lineTo(mx + side * sq, my + y);
    }
    ctx.closePath();
    ctx.fillStyle = 'rgba(236, 246, 255, ' + (0.85 * a) + ')';
    ctx.fill();
  }

  // ---------- real meteor showers (peak date and how strong they are) ----------
  const SHOWERS = [
    { name: 'Quadrantids', m: 1, d: 3, power: 2 },
    { name: 'Lyrids', m: 4, d: 22, power: 1 },
    { name: 'Eta Aquariids', m: 5, d: 6, power: 1 },
    { name: 'Perseids', m: 8, d: 12, power: 2 },
    { name: 'Orionids', m: 10, d: 21, power: 1 },
    { name: 'Leonids', m: 11, d: 17, power: 1 },
    { name: 'Geminids', m: 12, d: 14, power: 2 },
    { name: 'Ursids', m: 12, d: 22, power: 1 },
  ];
  function dayOfYear(date) {
    const a = new Date(date.getFullYear(), 0, 1);
    return Math.floor((new Date(date.getFullYear(), date.getMonth(), date.getDate()) - a) / 86400000) + 1;
  }
  function showerTonight(date) {
    const y = date.getFullYear();
    const doy = dayOfYear(date);
    const yearLen = Math.round((new Date(y, 11, 31) - new Date(y, 0, 1)) / 86400000) + 1;
    for (const s of SHOWERS) {
      const sd = dayOfYear(new Date(y, s.m - 1, s.d));
      let diff = Math.abs(doy - sd);
      diff = Math.min(diff, yearLen - diff);
      if (diff <= 1) return s;
    }
    return null;
  }

  // ---------- live weather (open-meteo.com, no key). One cache shared by all scenes. ----------
  function weather() {
    const w = read(WKEY);
    if (!w || typeof w.t !== 'number') return null;
    if (Date.now() - w.t > 45 * 60000) return null;
    return w;
  }
  function saveWeather(w) { w.t = Date.now(); write(WKEY, w); return w; }
  function fetchWeather() {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) { reject(new Error('no location')); return; }
      navigator.geolocation.getCurrentPosition(async (pos) => {
        try {
          const url = 'https://api.open-meteo.com/v1/forecast?latitude=' + encodeURIComponent(pos.coords.latitude) +
            '&longitude=' + encodeURIComponent(pos.coords.longitude) + '&current=weather_code,temperature_2m';
          const res = await fetch(url);
          if (!res.ok) throw new Error('bad status');
          const d = await res.json();
          const c = d && d.current ? d.current : {};
          const code = typeof c.weather_code === 'number' ? c.weather_code : 0;
          const snow = code >= 71 && code <= 77;
          setPlace(pos.coords.latitude, pos.coords.longitude);
          resolve(saveWeather({
            code, snow, rain: code >= 51 && !snow,
            cold: typeof c.temperature_2m === 'number' ? c.temperature_2m : null,
          }));
        } catch (e) { reject(e); }
      }, () => reject(new Error('location off')), { timeout: 9000, maximumAge: 600000 });
    });
  }
  // Wire a "Use my weather" button. apply(w) runs with the fresh weather.
  function useWeatherButton(btn, apply, failMsg) {
    btn.addEventListener('click', () => {
      toast('Looking up the weather near you…');
      btn.disabled = true;
      fetchWeather().then((w) => {
        btn.disabled = false;
        apply(w);
      }).catch(() => {
        btn.disabled = false;
        toast(failMsg);
      });
    });
  }

  // ---------- scene kit ----------
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const rand = (a, b) => a + Math.random() * (b - a);
  const lerp = (a, b, k) => a + (b - a) * k;
  function mix(a, b, k) { return [Math.round(lerp(a[0], b[0], k)), Math.round(lerp(a[1], b[1], k)), Math.round(lerp(a[2], b[2], k))]; }
  function rgb(c, a) { return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + a + ')'; }

  let toastTimer = 0;
  function toast(msg, ms = 2600) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), ms);
  }

  // A Web Audio context with a silent master gain, or null when sound is not available.
  function audioBase() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try {
      const ac = new AC();
      const master = ac.createGain();
      master.gain.value = 0.0001;
      master.connect(ac.destination);
      return { ac, master };
    } catch (e) { return null; }
  }
  // A noise buffer to loop: brown is low and soft, white is thin and bright.
  function noiseBuffer(ac, seconds, brown) {
    const len = Math.floor(ac.sampleRate * seconds);
    const buf = ac.createBuffer(1, len, ac.sampleRate);
    const d = buf.getChannelData(0);
    if (brown) {
      let last = 0;
      for (let i = 0; i < len; i++) { const wn = Math.random() * 2 - 1; last = (last + 0.02 * wn) / 1.02; d[i] = last * 3.2; }
    } else {
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    }
    return buf;
  }

  function registerSW() {
    if ('serviceWorker' in navigator) {
      window.addEventListener('load', () => { navigator.serviceWorker.register('sw.js').catch(() => {}); });
    }
  }

  return {
    visit,
    reduceMotion, setReduceMotion,
    soundPref, setSoundPref, followWeather, setFollowWeather,
    clockStr, hourNow, season, nightK, moonPhase, moonDisc, showerTonight,
    place, setPlace, sunTimes,
    weather, saveWeather, fetchWeather, useWeatherButton,
    clamp, rand, lerp, mix, rgb, toast, audioBase, noiseBuffer, registerSW,
  };
})();
