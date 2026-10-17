const regions = new Intl.DisplayNames(['en'], { type: 'region' });
const codes =
  'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW'.split(
    ' ',
  );
export const normalizeLocation = (value: string) =>
  value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\bbangalore\b/g, 'bengaluru')
    .replace(/\bgurgaon\b/g, 'gurugram');
const aliases: Record<string, string> = {
  uk: 'GB',
  usa: 'US',
  uae: 'AE',
  bharat: 'IN',
  'south korea': 'KR',
  'north korea': 'KP',
  russia: 'RU',
};
const byName = new Map(codes.map((c) => [normalizeLocation(regions.of(c) || c), c]));
export function countryCodeForLocation(value: string) {
  const normalized = normalizeLocation(value);
  return (
    aliases[normalized] ||
    byName.get(normalized) ||
    (codes.includes(value.trim().toUpperCase()) ? value.trim().toUpperCase() : '')
  );
}
export function countryName(code: string) {
  return codes.includes(code.toUpperCase()) ? regions.of(code.toUpperCase()) || '' : '';
}
export function locationLabel(location: {
  city?: unknown;
  region?: unknown;
  country?: unknown;
  remote?: unknown;
}) {
  const parts = [
    location.city,
    location.region,
    countryName(String(location.country || '')),
  ].filter((v): v is string => typeof v === 'string' && !!v.trim());
  return (
    [...new Set(parts)].join(', ').slice(0, 280) + (location.remote === true ? ' · Remote' : '')
  );
}
const europe = new Set(
  'AD AL AT AX BA BE BG BY CH CY CZ DE DK EE ES FI FO FR GB GG GI GR HR HU IE IM IS IT JE LI LT LU LV MC MD ME MK MT NL NO PL PT RO RS RU SE SI SJ SK SM UA VA'.split(
    ' ',
  ),
);
export function europeFeedUnsupported(locations: string[]) {
  return (
    locations.length > 0 &&
    locations.every((l) => {
      const code = countryCodeForLocation(l);
      return !!code && !europe.has(code);
    })
  );
}
