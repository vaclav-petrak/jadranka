// Phone numbers: the international prefix is mandatory, and it gives a first guess
// of the guest's nationality.

const PREFIXES: Record<string, string> = Object.fromEntries((
  '1US 7RU 76KZ 77KZ 20EG 27ZA 30GR 31NL 32BE 33FR 34ES 36HU 39IT 40RO 41CH 43AT 44GB 45DK 46SE 47NO 48PL 49DE ' +
  '51PE 52MX 53CU 54AR 55BR 56CL 57CO 58VE 60MY 61AU 62ID 63PH 64NZ 65SG 66TH 81JP 82KR 84VN 86CN 90TR 91IN 92PK 93AF 94LK 95MM 98IR ' +
  '211SS 212MA 213DZ 216TN 218LY 220GM 221SN 222MR 223ML 224GN 225CI 226BF 227NE 228TG 229BJ 230MU 231LR 232SL 233GH 234NG ' +
  '235TD 236CF 237CM 238CV 239ST 240GQ 241GA 242CG 243CD 244AO 245GW 248SC 249SD 250RW 251ET 252SO 253DJ 254KE 255TZ 256UG 257BI ' +
  '258MZ 260ZM 261MG 262RE 263ZW 264NA 265MW 266LS 267BW 268SZ 269KM 291ER 297AW 298FO 299GL ' +
  '350GI 351PT 352LU 353IE 354IS 355AL 356MT 357CY 358FI 359BG 370LT 371LV 372EE 373MD 374AM 375BY 376AD 377MC 378SM 380UA ' +
  '381RS 382ME 383XK 385HR 386SI 387BA 389MK 420CZ 421SK 423LI ' +
  '501BZ 502GT 503SV 504HN 505NI 506CR 507PA 509HT 590GP 591BO 592GY 593EC 594GF 595PY 596MQ 597SR 598UY 599CW ' +
  '670TL 673BN 674NR 675PG 676TO 677SB 678VU 679FJ 680PW 682CK 685WS 686KI 687NC 688TV 689PF 691FM 692MH ' +
  '850KP 852HK 853MO 855KH 856LA 880BD 886TW 960MV 961LB 962JO 963SY 964IQ 965KW 966SA 967YE 968OM 970PS 971AE 972IL 973BH 974QA ' +
  '975BT 976MN 977NP 992TJ 993TM 994AZ 995GE 996KG 998UZ'
).split(' ').map(x => [x.slice(0, -2), x.slice(-2)]));

export const COUNTRIES = [...new Set([...Object.values(PREFIXES), 'CA'])].sort();

/** Digits with a leading '+' ("00420 777…" → "+420777…"); without a prefix just the digits. */
export function compactPhone(phone: string): string {
  const s = phone.replace(/\(0\)/g, '').replace(/[^\d+]/g, '').replace(/^00/, '+');
  return (s.startsWith('+') ? '+' : '') + s.replace(/\D/g, '');
}

/** Country of the phone prefix, or null without a (known) prefix. */
export function phoneCountry(phone: string): string | null {
  const s = compactPhone(phone);
  if (!s.startsWith('+')) return null;
  for (const n of [3, 2, 1]) {
    const hit = PREFIXES[s.slice(1, 1 + n)];
    if (hit) return hit;
  }
  return null;
}

export function validPhone(phone: string): boolean {
  if (/[^\d\s+()./-]/.test(phone)) return false;
  const digits = compactPhone(phone).slice(1).length;
  const country = phoneCountry(phone);
  if (!country) return false;
  if (country === 'CZ' || country === 'SK') return digits === 12;
  // +1 and +7 numbers have 11 digits; this also catches a local "777 123 456" typed as "+777 123 456".
  if (/^\+[17]/.test(compactPhone(phone))) return digits === 11;
  return digits >= 9 && digits <= 15;
}

export const PHONE_ERROR = 'Zadejte telefon i s mezinárodní předvolbou, např. +420 777 123 456.';
