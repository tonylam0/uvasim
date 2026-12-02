// Live Charlottesville weather from Open-Meteo (free, no key, CORS-enabled).
// Polled every 10 minutes; `?wx=clear|cloudy|rain|storm|snow|fog` forces a state for testing.
import { ORIGIN } from '../geo.js';

const URL_ =
  `https://api.open-meteo.com/v1/forecast?latitude=${ORIGIN.lat}&longitude=${ORIGIN.lon}` +
  '&current=temperature_2m,weather_code,cloud_cover,precipitation,wind_speed_10m,wind_direction_10m' +
  '&temperature_unit=fahrenheit&wind_speed_unit=ms';
const POLL_MS = 10 * 60 * 1000;

// WMO weather interpretation codes -> label + render parameters.
function fromCode(code) {
  if (code === 0) return { label: 'Clear' };
  if (code === 1) return { label: 'Mostly clear' };
  if (code === 2) return { label: 'Partly cloudy' };
  if (code === 3) return { label: 'Overcast' };
  if (code === 45 || code === 48) return { label: 'Fog', fog: 1 };
  if (code >= 51 && code <= 57) return { label: 'Drizzle', precip: 'rain', intensity: 0.3 };
  if (code >= 61 && code <= 67) return { label: 'Rain', precip: 'rain', intensity: code === 61 ? 0.5 : code === 63 ? 0.75 : 1 };
  if (code >= 71 && code <= 77) return { label: 'Snow', precip: 'snow', intensity: code === 71 ? 0.5 : code === 73 ? 0.75 : 1 };
  if (code >= 80 && code <= 82) return { label: 'Showers', precip: 'rain', intensity: 0.5 + (code - 80) * 0.25 };
  if (code === 85 || code === 86) return { label: 'Snow showers', precip: 'snow', intensity: code === 85 ? 0.6 : 1 };
  if (code >= 95) return { label: 'Thunderstorm', precip: 'rain', intensity: 1, storm: true };
  return { label: 'Clear' };
}

const PRESETS = {
  clear: { code: 0, cloud: 5 },
  cloudy: { code: 3, cloud: 100 },
  rain: { code: 63, cloud: 100 },
  storm: { code: 95, cloud: 100 },
  snow: { code: 73, cloud: 100 },
  fog: { code: 45, cloud: 100 },
};

export class Weather {
  constructor(override) {
    this.state = {
      label: 'Clear', tempF: null, cloud: 0.2, precip: 'none', intensity: 0, fog: 0, storm: false,
      windMs: 2, windFromDeg: 270, live: false,
    };
    this.listeners = [];
    if (override && PRESETS[override]) {
      const p = PRESETS[override];
      this.apply({ weather_code: p.code, cloud_cover: p.cloud, temperature_2m: 50, wind_speed_10m: 4, wind_direction_10m: 250 });
      this.state.live = false;
    } else {
      this.poll();
      setInterval(() => this.poll(), POLL_MS);
    }
  }

  onChange(fn) {
    this.listeners.push(fn);
    fn(this.state);
  }

  async poll() {
    try {
      const res = await fetch(URL_, { signal: AbortSignal.timeout(15000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const { current } = await res.json();
      this.apply(current);
      this.state.live = true;
    } catch (err) {
      console.warn('[uvasim] weather unavailable:', err.message);
    }
  }

  apply(c) {
    const w = fromCode(c.weather_code);
    Object.assign(this.state, {
      label: w.label,
      tempF: c.temperature_2m,
      cloud: Math.max((c.cloud_cover ?? 0) / 100, w.precip || w.fog ? 0.9 : 0),
      precip: w.precip || 'none',
      intensity: w.intensity || 0,
      fog: w.fog || (w.precip ? 0.35 * (w.intensity || 0) : 0),
      storm: !!w.storm,
      windMs: c.wind_speed_10m ?? 2,
      windFromDeg: c.wind_direction_10m ?? 270,
    });
    for (const fn of this.listeners) fn(this.state);
  }
}
