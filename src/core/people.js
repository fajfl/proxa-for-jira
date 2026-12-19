// Forms of a known name, and personal details with a fixed format or label. pii-model.js finds the rest by reading the sentence.

// Words in a display name that are not part of a person's name.
const NOT_NAME = new Set(`the this that these those there here i we you he she it they my your our his her their please can could would will is are was were do does did has have had hi hello hey dear thanks thank regards cheers best sincerely and or but if when while where what why who how no not yes ok okay sure got let good happy confirmed great perfect noted understood prof mr mrs ms mx dr
monday tuesday wednesday thursday friday saturday sunday january february march april may june july august september october november december
agent customer client support team inbox helpdesk desk service services care billing sales admin system queue portal bot center centre account order invoice ticket card bank payment refund shipping address email phone mobile password login user subject date from to re fwd sent api app web pro plus premium enterprise standard error status update version street road avenue lane drive
apple google microsoft amazon jira confluence atlassian slack github visa mastercard amex paypal android chrome firefox safari windows linux excel outlook`.trim().split(/\s+/));
const SHARED_INBOX = /\b(?:support|inbox|helpdesk|help desk|service|customer|billing|team|queue|portal|bot|triage|admin|system|care|noreply|no-reply|automation)\b|客服|信箱|機器人|中心|佇列|系統|支援/i;
const COMPOUND = /^(?:歐陽|司馬|上官|諸葛|范姜|張簡|司徒|端木|皇甫)/;

/** People are often written by first name only: "Emma Johnson" -> "Emma", 王小明 -> 小明. Shared inboxes are not people. */
export function nameForms(name) {
  name = String(name ?? "").trim();
  if (!name || SHARED_INBOX.test(name)) return [];
  if (/^[\u4e00-\u9fff]{3}$/.test(name)) return [name, name.slice(1)];
  if (/^[\u4e00-\u9fff]{4}$/.test(name) && COMPOUND.test(name)) return [name, name.slice(2)];
  return [name, ...name.split(/\s+/).filter((part) => part.length >= 3 && !part.includes(".") && part !== name && !NOT_NAME.has(part.toLowerCase()))];
}

const MONTH = "(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?";
const DATE = `\\d{4}\\s?[-/.年]\\s?\\d{1,2}\\s?[-/.月]\\s?\\d{1,2}日?|\\d{1,2}[-/. ]\\d{1,2}[-/. ]\\d{2,4}|\\d{1,2}(?:st|nd|rd|th)?[ -](?:of )?${MONTH},?[ -]\\d{2,4}|${MONTH}\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+\\d{4}|民國?\\s?\\d{2,3}\\s?年\\s?\\d{1,2}\\s?月\\s?\\d{1,2}\\s?日`;

const POSTCODE = "(?:\\d{5}-\\d{4}|\\d{6}|\\d{5}|\\d{4}|\\d{3} \\d{3}|[A-Z]\\d[A-Z] ?\\d[A-Z]\\d|[A-Z]{1,2}\\d[A-Z\\d]? ?\\d[A-Z]{2})\\b";
const PLACE = `(?!${POSTCODE})[A-Z][\\w'’.-]*(?<![.])`;
const UNIT = "(?:Apt|Apartment|Flat|Unit|Suite|Ste|Floor|Level|Room|Block|House|Plot|Villa|Door)\\.?(?: No\\.?)? ?#?\\w+";
const STREET = "(?:Street|St|Road|Rd|Avenue|Ave|Boulevard|Blvd|Lane|Ln|Drive|Dr|Court|Ct|Way|Terrace|Crescent|Cres|Place|Pl|Square|Sq|Close|Highway|Hwy|Parkway|Pkwy|Grove|Gardens|Row|Walk|Quay|Circle|Cir|Trail|Parade|Esplanade|Mews|Marg|Nagar)\\b\\.?";
const REST = `(?:,? ${UNIT})?(?:, ?(?:${UNIT}|${PLACE}(?: ${PLACE}){0,3})){0,4}(?:,? ${POSTCODE})?`;
const TW_CITY = "(?:[台臺]北|新北|桃園|[台臺]中|[台臺]南|高雄|基隆|新竹|嘉義|苗栗|彰化|南投|雲林|屏東|宜蘭|花蓮|[台臺]東|澎湖|金門|連江)[市縣]";

/** [kind, regex, capture group] in the same shape as the formats in customer-chat.js. */
export const PERSONAL_FORMATS = [
  // Speaker labels and family introductions often contain lower-case names.
  ["NAME", /\b(?:chat|message|call|email)\s+from\s+([a-z]{2,24})(?=\s*[:：])/gi, 1],
  ["NAME", /\b(?:brother|sister|father|mother|son|daughter|partner)\s+([a-z]{2,24})\s+(?:at|via)\s+\1(?:[.+_-][a-z0-9._+-]{1,60})?@[a-z0-9.-]{1,100}\.[a-z]{2,}/gi, 1],
  ["NAME", /(?:女兒|兒子|孩子|家屬|母親|父親)([\p{Script=Han}]{2,4}?)(?=報名|申請|預約|就讀|入學|參加)/gu, 1],
  ["BIRTHDAY", new RegExp(`(?:\\bd\\.?o\\.?b\\b\\.?|\\bdate of birth|\\bbirth ?dates?|\\bbirthday|\\bborn|生日|出生(?:年月日|日期)?)[^\\d\\n]{0,12}?(${DATE})(?!\\d)`, "gi"), 1],
  ["ADDRESS", new RegExp(`(?<![\\w-])(?:${UNIT}, ?)?\\d{1,5}[A-Za-z]?(?:[-/]\\d{1,5})? (?:[A-Z\\d][\\w'’.-]* ){1,4}?${STREET}${REST}`, "g"), 0],
  ["ADDRESS", new RegExp(`(?<![\\w-])${UNIT}, ?${PLACE}(?: ${PLACE}){0,3}(?:, ?${PLACE}(?: ${PLACE}){0,3}){0,4},? ${POSTCODE}`, "g"), 0],
  ["ADDRESS", /(?:address(?: is|:)?|live at|lives at|living at|ship(?:ped)? (?:it )?to|deliver(?:ed)? (?:it )?to|mail(?:ed)? (?:it )?to|send (?:it )?to)\s+(\d{1,5}[a-z]?\s+(?:[a-z'.-]+\s+){1,3}?(?:street|st|road|rd|avenue|ave|blvd|lane|ln|drive|dr|court|way|terrace|crescent|place|close)\b(?:,?\s*(?:apt|unit|flat|suite)\s*\w+)?(?:,\s*[a-z]+(?: [a-z]+)?){0,2}(?:,?\s+[a-z]{0,3}\s*\d{4,6}\b)?)/gi, 1],
  ["ADDRESS", /\bP\.?\s?O\.? Box \d+/gi, 0],
  ["ADDRESS", new RegExp(`(?:\\d{3,6}\\s?)?${TW_CITY}(?:[\\u4e00-\\u9fff]{1,3}[區鄉鎮市])?[\\u4e00-\\u9fff\\d]{1,12}?(?:路|街|大道|道|巷|村|里)[\\u4e00-\\u9fff\\d０-９之\\-－]{0,16}?\\d+(?:之\\d+)?號(?:之\\d+)?(?:\\s?(?:地下)?[\\d一二三四五六七八九十]+樓(?:之\\d+)?)?(?:\\s?[A-Z\\d]+室)?`, "g"), 0],
  // Phone numbers without a country code: UK, Ireland, Australia, India, and any long number after "call me on".
  ["PHONE", /(?<![\d#-])\(?0\d{2,4}\)?[ -]\d{3,4}[ -]?\d{3,4}(?![\d-])/g, 0],
  ["PHONE", /(?<![\w#-])0[47]\d{8,9}(?![\w-])/g, 0],
  ["PHONE", /(?<![\w#-])[6-9]\d{4}[ -]\d{5}(?![\d-])/g, 0],
  ["PHONE", /\b(?:phone|mobile|cell|tel|telephone|whatsapp|call(?:back)?|ring|text|reach)\b(?:(?!\b(?:order|ticket|ref|reference|invoice|case|version|code|error)\b)[^\d\n+(]){0,24}(?!\d{4}-\d{2}-\d{2})(\+?\(?\d[\d ().-]{6,16}\d)(?![\d-])/gi, 1],
  ["ID", /(?<![\w-])\d{3}-\d{2}-\d{4}(?![\w-])/g, 0],
  ["ID", /\b(?:SSN|social security|SIN|social insurance|ITIN|TIN|TFN|tax file|PAN|Aadhaa?r|NINO|NI|national insurance|NHS|Medicare|passport|driver'?s?'? licen[cs]e|licen[cs]e|護照)(?![a-z])(?:\s+(?:number|no\.?|card|#|號碼))*\s*(?:is|was|:|：|#)?\s*([A-Z]{0,5}[ -]?\d[\d -]{2,16}\d(?:[ -]?[A-Z]\b)?)/gi, 1],
  ["ID", /(?<![A-Z0-9])[A-CEGHJ-PR-TW-Z]{2} ?\d{2} ?\d{2} ?\d{2} ?[A-D](?![A-Z0-9])/g, 0], // UK national insurance number
  ["ACCOUNT", /\bIBAN\b[^A-Z\n]{0,12}([A-Z]{2}\d{2}(?: ?[A-Z0-9]{2,4}){3,8})(?![A-Z0-9])/g, 1],
  ["ACCOUNT", /\b(?:BSB(?:\s?\/\s?acct?)?|sort code|routing(?: number)?|a\/c|acct?)\b[^\d\n]{0,12}(\d[\d -]{4,20}\d)(?!\d)/gi, 1],
  ["ID", /\bMRN[ :#-]*\d{5,}\b/g, 0],
  ["ID", /(?:\b(?:(?:student|faculty|staff|employee|patient|member(?:ship)?|national|citizen|resident|badge|library)\s?(?:ID|no\.?|number|card)|passport|driver'?s?'? licen[cs]e|licen[cs]e)|學號|員工編號|病歷號碼?|會員編號|駕照號碼?|居留證號碼?)(?:\s?(?:number|no\.?|is|為|是))*\s*[:：#]?\s*\(?((?=[A-Z-]*\d)[A-Z]{0,5}-?[A-Z0-9]{0,4}\d{4,}[A-Z0-9-]*)/gi, 1],
  ["ID", /護照[^。\n]{0,20}?([A-Z]{0,2}\d{8,9})(?!\d)/g, 1],
  ["ACCOUNT", /(?:帳號|帳戶|電號|水號|戶號|客戶編號)\s*[:：為是]?\s*((?:[A-Z]{2,6}-){1,3}\d{4,})/g, 1],
  // "my account is X", "login is X", "resident ID X": whatever follows, when it has a digit or looks like a handle.
  ["ACCOUNT", /\b(?:account|login|username|user ?name|user ?id|handle|profile)(?: number| no\.?| #| id| name)?(?:\s+(?:is|was|named|called)|:)?\s+["'“]?((?=[A-Za-z_./-]*\d)[A-Za-z0-9]+(?:[-_./][A-Za-z0-9]+)+|[a-z]+(?:[-_.][a-z0-9]+)+)(?![\w@])/gi, 1],
  ["ACCOUNT", /(?:帳號|帳戶|電號|水號|戶號)\s*[:：為是]?\s*((?=[A-Za-z_-]*\d)[A-Za-z0-9]+(?:[-_][A-Za-z0-9]+)+)/g, 1],
  ["ID", /(?:\b(?:applicant|resident|citizen|student|member|patient|employee|national|tax|voter|customer)\s?(?:ID|number|no\.?)|(?:身分|身份)?(?:識別碼|證字號|證號))\s*(?:is|was|為|是)?\s*[:：#]?\s*((?=[A-Za-z-]*\d)[A-Z0-9]+(?:-[A-Z0-9]+)+)/gi, 1],
  ["ACCOUNT", /\baccount(?: number| no\.?| #| id)?(?: is)?\s*[:#]?\s+((?:[A-Z]{2,6}-){1,3}\d{4,})/gi, 1],
];
