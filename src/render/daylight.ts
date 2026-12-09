/**
 * The time of day where the player is, and roughly when the sun rises and sets there.
 *
 * Only the browser's time zone is used (no location is asked for). A time zone
 * says what the clock reads and which part of the world it is, not where in it
 * the player stands, so sunrise and sunset are estimates: the latitude is a
 * typical one for the zone's region, and the sun is taken to be highest at
 * noon standard time. Expect them to be right to within an hour or so at
 * middle latitudes.
 *
 * Without a usable time zone, US Central time is used.
 */

export const FALLBACK_ZONE = 'America/Chicago';

/** The player's IANA time zone, or the fallback. */
export function playerZone(): string {
  try {
    const z = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (z) {
      offsetMinutes(new Date(), z); // throws on a name this browser does not know
      return z;
    }
  } catch {
    /* fall through */
  }
  return FALLBACK_ZONE;
}

/** Minutes the zone's clock is ahead of UTC at that moment. */
export function offsetMinutes(at: Date, zone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(at);
  const n = (type: string): number => Number(parts.find((p) => p.type === type)?.value);
  const asUtc = Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'), n('second'));
  return Math.round((asUtc - at.getTime()) / 60000);
}

const SOUTH = /^(Australia|Antarctica)\/|^Pacific\/(Auckland|Chatham|Fiji|Tongatapu|Apia|Noumea|Port_Moresby|Efate|Rarotonga|Tahiti|Easter)|^America\/(Sao_Paulo|Argentina|Buenos_Aires|Santiago|Montevideo|Asuncion|Lima|La_Paz|Punta_Arenas|Bahia|Recife|Fortaleza|Cuiaba|Campo_Grande|Porto_Velho|Rio_Branco|Maceio|Araguaina)|^Africa\/(Johannesburg|Maputo|Harare|Lusaka|Windhoek|Gaborone|Maseru|Mbabane|Blantyre|Luanda|Lubumbashi|Dar_es_Salaam)|^Indian\/(Mauritius|Reunion|Antananarivo)/;
const TROPICS = /^America\/(Bogota|Caracas|Guayaquil|Panama|Costa_Rica|Guatemala|Managua|Manaus|Belem|Lima|Puerto_Rico|Jamaica|Havana|Santo_Domingo|Cancun|Merida|Mexico_City|Fortaleza|Recife|Porto_Velho|Rio_Branco)|^Africa\/(Lagos|Accra|Nairobi|Kampala|Kinshasa|Addis_Ababa|Abidjan|Dakar|Khartoum|Luanda|Dar_es_Salaam|Douala|Libreville)|^Asia\/(Singapore|Jakarta|Kuala_Lumpur|Manila|Bangkok|Ho_Chi_Minh|Saigon|Colombo|Kolkata|Calcutta|Dhaka|Yangon|Phnom_Penh|Kuching|Makassar|Brunei|Hong_Kong|Taipei)|^Pacific\/(Honolulu|Guam|Port_Moresby|Fiji|Tahiti|Apia|Tongatapu)|^Indian\//;
const HIGH = /^Europe\/(Oslo|Stockholm|Helsinki|Copenhagen|Tallinn|Riga|Vilnius|Moscow|London|Dublin|Amsterdam|Berlin|Warsaw|Minsk)|^Atlantic\/Reykjavik|^America\/(Anchorage|Juneau|Edmonton|Winnipeg|Regina|Vancouver|St_Johns|Halifax)/;

/** A typical latitude for the zone, in degrees (south is negative). */
export function zoneLatitude(zone: string): number {
  const tropical = TROPICS.test(zone);
  if (SOUTH.test(zone)) return tropical ? -12 : -34;
  if (tropical) return 12;
  if (HIGH.test(zone)) return 54;
  if (/^Europe\//.test(zone)) return 46;
  if (/^Africa\//.test(zone)) return 15;
  if (/^Asia\//.test(zone)) return 34;
  return 39;
}

export interface SunTimes {
  zone: string;
  /** Hours on the zone's clock, 0..24. */
  sunrise: number;
  sunset: number;
  /** What the zone's clock reads now, in hours. */
  hour: number;
}

export function sunTimes(at: Date, zone: string = playerZone()): SunTimes {
  const off = offsetMinutes(at, zone);
  const local = new Date(at.getTime() + off * 60000);
  const year = local.getUTCFullYear();
  const dayOfYear = Math.floor((Date.UTC(year, local.getUTCMonth(), local.getUTCDate()) - Date.UTC(year, 0, 0)) / 86400000);
  // standard time is the smaller of the winter and summer offsets; anything above it is daylight saving
  const standard = Math.min(offsetMinutes(new Date(Date.UTC(year, 0, 1, 12)), zone), offsetMinutes(new Date(Date.UTC(year, 6, 1, 12)), zone));
  const noon = 12 + (off - standard) / 60;
  const lat = (zoneLatitude(zone) * Math.PI) / 180;
  const decl = ((-23.44 * Math.PI) / 180) * Math.cos((2 * Math.PI * (dayOfYear + 10)) / 365);
  // the sun's centre 0.83° below the horizon, as almanacs count sunrise
  const cosH = (Math.sin((-0.83 * Math.PI) / 180) - Math.sin(lat) * Math.sin(decl)) / (Math.cos(lat) * Math.cos(decl));
  const half = (Math.acos(Math.max(-1, Math.min(1, cosH))) * 12) / Math.PI;
  return { zone, sunrise: noon - half, sunset: noon + half, hour: local.getUTCHours() + local.getUTCMinutes() / 60 + local.getUTCSeconds() / 3600 };
}

export interface Daylight {
  /** The sun is up: between sunrise and sunset. */
  day: boolean;
  /** Brightness of the sky, 0 (night) .. 1 (full day), easing through twilight. */
  light: number;
  /** 0..1: the warm colour of the hour around sunrise and sunset. */
  warm: number;
}

const smooth = (a: number, b: number, v: number): number => {
  const t = Math.max(0, Math.min(1, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** The sky at clock time `hour` on a day with these sun times. */
export function daylightAt(hour: number, sunrise: number, sunset: number): Daylight {
  const h = ((hour % 24) + 24) % 24;
  const TW = 0.6; // hours of twilight either side
  const light = Math.min(smooth(sunrise - TW, sunrise + TW, h), 1 - smooth(sunset - TW, sunset + TW, h));
  const near = Math.min(Math.abs(h - sunrise), Math.abs(h - sunset));
  return { day: h >= sunrise && h < sunset, light, warm: Math.exp(-((near / 0.75) ** 2)) };
}
