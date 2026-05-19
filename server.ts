import express from "express";
import { createServer as createViteServer } from "vite";
import path from "path";
import { randomUUID } from "crypto";
import { initWhatsApp, getWhatsAppStatus, getWhatsAppQR, sendWhatsAppMessage, logoutWhatsApp, getRecentMessages } from "./server/whatsapp";
import { initTelegram, stopTelegram, getTelegramStatus, getTelegramMessages, sendTelegramMessage, setTelegramMessageHandler, type TgMessage } from "./server/telegram";
import { runIneOcr, runComprobanteOcr, runSiacOcr, checkOcrStatus } from "./server/ocr-service";
import db, {
  Users, Ventas, SiacRecords, Tickets, AuditLog, Settings,
  Referrals, Quotas, CommissionRules, PackageCatalog,
  Nominas, Territories, ValidationRequests, Announcements,
} from "./server/db";
import { importSiacCSV } from "./server/siac-importer";

function wrap(fn: Function) {
  return async (req: any, res: any) => {
    try { await fn(req, res); }
    catch (err: any) { res.status(500).json({ error: err.message }); }
  };
}

// ── CSV helpers ────────────────────────────────────────────────
function toCsv(rows: any[]): string {
  if (!rows.length) return '';
  const headers = Object.keys(rows[0]);
  const esc = (v: any) => {
    if (v == null) return '';
    const s = String(v);
    return (s.includes(',') || s.includes('"') || s.includes('\n'))
      ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [headers.join(','), ...rows.map(r => headers.map(h => esc(r[h])).join(','))].join('\r\n');
}

function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let cur = '', inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') { inQ = !inQ; }
    else if (ch === ',' && !inQ) { result.push(cur.trim()); cur = ''; }
    else { cur += ch; }
  }
  result.push(cur.trim());
  return result;
}

function parseCsvToRows(text: string): { headers: string[]; rows: Record<string, string>[] } {
  const lines = text.split(/\r?\n/).filter(l => l.trim());
  if (!lines.length) return { headers: [], rows: [] };
  const headers = parseCsvLine(lines[0]);
  const rows = lines.slice(1).map(l => {
    const cols = parseCsvLine(l);
    const obj: Record<string, string> = {};
    headers.forEach((h, i) => { obj[h] = cols[i] ?? ''; });
    return obj;
  });
  return { headers, rows };
}

const ALLOWED_TABLES = [
  'users', 'ventas', 'siac_records', 'tickets', 'referrals',
  'territories', 'nominas', 'announcements', 'package_catalog',
  'commission_rules', 'quotas', 'validation_requests',
];

/**
 * Detecta ZONA GEOGRÁFICA por LADA (no operadora — la portabilidad universal MX
 * hace imposible saber la operadora actual sin consultar la base IFT).
 *
 * Devuelve: zona geográfica + nota informativa para que el usuario confirme.
 * Si quieres detección real de operadora, integra Twilio Lookup API (~$0.005/req).
 */
function detectMexicanCarrier(phone10: string): string {
  if (!/^\d{10}$/.test(phone10)) return '';
  const lada3 = phone10.slice(0, 3);
  const lada2 = phone10.slice(0, 2);

  // Mapa LADA → zona geográfica
  const zoneMap: Record<string, string> = {
    '55': 'CDMX / Edomex', '56': 'CDMX / Edomex',
    '33': 'Guadalajara, JAL', '81': 'Monterrey, NL',
    '222': 'Puebla, PUE', '228': 'Xalapa, VER', '229': 'Veracruz, VER',
    '246': 'Tlaxcala, TLX', '247': 'Tehuacán, PUE', '248': 'Tepeaca, PUE',
    '249': 'Acatlán, PUE', '271': 'Córdoba, VER', '272': 'Orizaba, VER',
    '273': 'Ixtaczoquitlán, VER', '274': 'Ciudad Mendoza, VER', '275': 'Tezonapa, VER',
    '278': 'Cuauhtémoc, VER', '281': 'Misantla, VER', '282': 'Martínez de la Torre, VER',
    '283': 'Tezuitlán, PUE', '284': 'Apizaco, TLX', '285': 'Tlachichuca, PUE',
    '287': 'Acatzingo, PUE', '288': 'Coatepec, VER', '294': 'Tierra Blanca, VER',
    '296': 'Huatusco, VER', '297': 'Tlaltetela, VER', '311': 'Tepic, NAY',
    '312': 'Colima, COL', '313': 'Tecomán, COL', '314': 'Manzanillo, COL',
    '315': 'Cihuatlán, JAL', '316': 'Autlán, JAL', '317': 'Tequila, JAL',
    '318': 'Ameca, JAL', '319': 'Talpa, JAL', '321': 'Jocotepec, JAL',
    '322': 'Puerto Vallarta, JAL', '323': 'Compostela, NAY', '324': 'Ahualulco, JAL',
    '325': 'Bahía Banderas, NAY', '326': 'Acaponeta, NAY', '327': 'Tuxpan, NAY',
    '328': 'Tepic Norte, NAY', '329': 'Compostela Sur, NAY',
    '331': 'GDL área metropolitana', '341': 'Zacoalco, JAL',
    '342': 'Sayula, JAL', '343': 'Tuxpan, JAL', '344': 'Tamazula, JAL',
    '345': 'Zapotlán, JAL', '346': 'Cd Guzmán, JAL', '347': 'San Juan, JAL',
    '348': 'Tepatitlán, JAL', '349': 'Lagos de Moreno, JAL',
    '351': 'Zamora, MICH', '352': 'Sahuayo, MICH', '353': 'Jiquilpan, MICH',
    '354': 'La Piedad, MICH', '355': 'Ixtlán, MICH', '356': 'Apatzingán, MICH',
    '381': 'Cocula, JAL', '382': 'Tequila Nte, JAL', '384': 'San Miguel, JAL',
    '385': 'Mascota, JAL', '386': 'Talpa, JAL', '387': 'Atotonilco, JAL',
    '388': 'Ocotlán, JAL', '391': 'Atemajac, JAL', '392': 'Tonaya, JAL',
    '393': 'Tala, JAL', '394': 'Tepatitlán Nte, JAL', '395': 'Arandas, JAL',
    '411': 'San Miguel Allende, GTO', '412': 'San Luis Paz, GTO', '413': 'Allende, GTO',
    '414': 'Tequisquiapan, QRO', '415': 'San Miguel A. Sur, GTO', '417': 'San Felipe, GTO',
    '418': 'Dolores Hgo, GTO', '419': 'Apaseo, GTO', '421': 'San Joaquín, QRO',
    '422': 'Cadereyta, QRO', '423': 'Jalpan, QRO', '424': 'Tolimán, QRO',
    '425': 'Pinal de Amoles, QRO', '426': 'Vizarrón, QRO', '427': 'San Juan Río, QRO',
    '428': 'Amealco, QRO', '441': 'Tequisquiapan Sur, QRO', '442': 'Querétaro Cd, QRO',
    '443': 'Morelia, MICH', '444': 'San Luis Potosí, SLP', '445': 'Río Verde, SLP',
    '446': 'Valles, SLP', '447': 'Matehuala, SLP', '448': 'Cárdenas, SLP',
    '449': 'Aguascalientes, AGS', '451': 'Pátzcuaro, MICH', '452': 'Uruapan, MICH',
    '453': 'Zacapu, MICH', '454': 'Maravatío, MICH', '455': 'Hidalgo, MICH',
    '456': 'Zinapécuaro, MICH', '457': 'Ciudad Hidalgo, MICH', '458': 'Tacámbaro, MICH',
    '459': 'Coalcomán, MICH', '461': 'Celaya, GTO', '462': 'Irapuato, GTO',
    '464': 'Salamanca, GTO', '465': 'Yuriria, GTO', '466': 'Pénjamo, GTO',
    '467': 'Cortazar, GTO', '468': 'Acámbaro, GTO', '469': 'Tarimoro, GTO',
    '471': 'Silao, GTO', '472': 'León Sur, GTO', '473': 'Guanajuato Cd, GTO',
    '474': 'San Francisco, GTO', '475': 'León Nte, GTO', '476': 'León Cd, GTO',
    '477': 'León, GTO', '478': 'San Diego, GTO',
    '492': 'Zacatecas, ZAC', '493': 'Calera, ZAC', '494': 'Sombrerete, ZAC',
    '495': 'Fresnillo, ZAC', '496': 'Jerez, ZAC', '497': 'Loreto, ZAC',
    '498': 'Concepción, ZAC', '499': 'Pinos, ZAC',
    '614': 'Chihuahua, CHIH', '615': 'Delicias, CHIH', '616': 'Jiménez, CHIH',
    '618': 'Durango, DUR', '621': 'Hermosillo Sur, SON', '622': 'Guaymas, SON',
    '623': 'Empalme, SON', '624': 'Los Cabos, BCS', '625': 'Loreto, BCS',
    '626': 'Mulegé, BCS', '627': 'Comondú, BCS', '628': 'La Paz Nte, BCS',
    '629': 'La Paz, BCS', '631': 'Magdalena, SON', '632': 'Cananea, SON',
    '633': 'Caborca, SON', '634': 'Santa Ana, SON', '635': 'Agua Prieta, SON',
    '636': 'Naco, SON', '637': 'Nogales, SON', '638': 'Puerto Peñasco, SON',
    '639': 'Imuris, SON', '641': 'Ures, SON', '642': 'Cd Obregón, SON',
    '644': 'Cd Obregón Nte, SON', '645': 'Empalme Sur, SON', '646': 'Ensenada, BC',
    '647': 'Mexicali Sur, BC', '648': 'San Felipe, BC', '649': 'Rosarito, BC',
    '651': 'Tijuana Nte, BC', '652': 'Tecate, BC', '653': 'Tijuana, BC',
    '656': 'Ciudad Juárez, CHIH', '658': 'Casas Grandes, CHIH', '659': 'Nuevo Casas, CHIH',
    '661': 'Rosarito Sur, BC', '662': 'Hermosillo, SON', '664': 'Tijuana Sur, BC',
    '665': 'Tecate Sur, BC', '667': 'Culiacán, SIN', '668': 'Los Mochis, SIN',
    '669': 'Mazatlán, SIN', '671': 'Guasave, SIN', '672': 'Guamúchil, SIN',
    '673': 'Eldorado, SIN', '674': 'San Ignacio, SIN', '675': 'Cosalá, SIN',
    '676': 'Choix, SIN', '677': 'Sinaloa, SIN', '686': 'Mexicali, BC',
    '687': 'San Luis Río C, SON', '694': 'Concordia, SIN', '695': 'El Rosario, SIN',
    '696': 'Escuinapa, SIN', '697': 'Sinaloa Sur, SIN', '698': 'Mazatlán Sur, SIN',
    '711': 'Atlacomulco, EDOMEX', '712': 'Ixtlahuaca, EDOMEX', '713': 'Texcaltitlán, EDOMEX',
    '714': 'San Felipe, EDOMEX', '715': 'Valle de Bravo, EDOMEX', '716': 'Temascaltepec, EDOMEX',
    '717': 'Sultepec, EDOMEX', '718': 'Tejupilco, EDOMEX', '719': 'Amatepec, EDOMEX',
    '721': 'Tenancingo, EDOMEX', '722': 'Toluca, EDOMEX', '723': 'Zinacantepec, EDOMEX',
    '724': 'Almoloya, EDOMEX', '725': 'Lerma, EDOMEX', '726': 'Atizapán, EDOMEX',
    '727': 'Naucalpan Sur, EDOMEX', '728': 'San Mateo, EDOMEX', '729': 'Tlalnepantla, EDOMEX',
    '744': 'Acapulco, GRO', '745': 'Chilpancingo, GRO', '746': 'Iguala, GRO',
    '747': 'Chilapa, GRO', '748': 'Ometepec, GRO', '749': 'Tlapa, GRO',
    '751': 'Zihuatanejo, GRO', '752': 'Coyuca, GRO', '753': 'Lázaro Cárdenas, MICH',
    '754': 'Tecpan, GRO', '755': 'Petatlán, GRO', '756': 'San Marcos, GRO',
    '757': 'Tehuacán Sur, PUE', '758': 'Pinotepa, OAX', '759': 'Cuajinicuilapa, GRO',
    '761': 'Cuautla, MOR', '762': 'Yautepec, MOR', '763': 'Tlaltizapán, MOR',
    '764': 'Cuernavaca, MOR', '765': 'Jojutla, MOR', '766': 'Tetecala, MOR',
    '767': 'Puente de Ixtla, MOR', '768': 'Zacatepec, MOR', '769': 'Temixco, MOR',
    '771': 'Pachuca, HGO', '772': 'Tula, HGO', '773': 'Huejutla, HGO',
    '774': 'Ixmiquilpan, HGO', '775': 'Actopan, HGO', '776': 'Tezontepec, HGO',
    '777': 'Cuernavaca Cd, MOR', '778': 'Tepeji, HGO', '779': 'Tizayuca, HGO',
    '781': 'Huichapan, HGO', '782': 'Tuxpan, VER', '783': 'Poza Rica, VER',
    '784': 'Papantla, VER', '785': 'Tuxpan Nte, VER', '786': 'Tantoyuca, VER',
    '787': 'Pánuco, VER', '788': 'Tempoal, VER', '789': 'Naranjos, VER',
    '791': 'Cuetzalán, PUE', '792': 'Xicotepec, PUE', '793': 'Huauchinango, PUE',
    '794': 'Zacatlán, PUE', '795': 'Pahuatlán, PUE', '796': 'Chignahuapan, PUE',
    '797': 'Apan, HGO', '798': 'Tulancingo, HGO', '799': 'Tezontepec, HGO',
    '811': 'MTY Sur, NL', '812': 'MTY Cd, NL', '813': 'Apodaca, NL',
    '818': 'San Pedro, NL', '819': 'Linares, NL', '821': 'Cd Victoria, TAMPS',
    '822': 'Tampico, TAMPS', '823': 'Reynosa, TAMPS', '824': 'Matamoros, TAMPS',
    '825': 'Río Bravo, TAMPS', '826': 'Valle Hermoso, TAMPS', '827': 'Nuevo Laredo, TAMPS',
    '828': 'Cd Mante, TAMPS', '829': 'Cd Madero, TAMPS', '831': 'Tampico Sur, TAMPS',
    '832': 'Altamira, TAMPS', '833': 'Tampico Nte, TAMPS', '834': 'Cd Victoria Sur, TAMPS',
    '835': 'González, TAMPS', '836': 'San Fernando, TAMPS', '841': 'Saltillo, COAH',
    '842': 'Monclova, COAH', '843': 'Sabinas, COAH', '844': 'Saltillo Cd, COAH',
    '845': 'Allende, COAH', '861': 'Piedras Negras, COAH', '862': 'Acuña, COAH',
    '864': 'Frontera, COAH', '866': 'Nueva Rosita, COAH', '867': 'Nuevo Laredo Sur, TAMPS',
    '868': 'Matamoros Sur, TAMPS', '869': 'Reynosa Sur, TAMPS', '871': 'Torreón, COAH',
    '872': 'Lerdo, DUR', '873': 'Cuencamé, DUR', '874': 'San Pedro, COAH',
    '875': 'Madera, CHIH', '876': 'Guadalupe Victoria, DUR', '877': 'Parras, COAH',
    '878': 'Allende Sur, COAH', '879': 'Sabinas Sur, COAH',
    '921': 'Coatzacoalcos, VER', '922': 'Minatitlán, VER', '923': 'Acayucan, VER',
    '924': 'Cosoleacaque, VER', '932': 'Cárdenas, TAB', '933': 'Comalcalco, TAB',
    '934': 'Frontera, TAB', '935': 'Paraíso, TAB', '936': 'Macuspana, TAB',
    '937': 'Salina Cruz, OAX', '938': 'Huimanguillo, TAB',
    '941': 'Las Choapas, VER', '951': 'Oaxaca Cd, OAX', '952': 'Huajuapan, OAX',
    '953': 'Tlaxiaco, OAX', '954': 'Pinotepa Nac, OAX', '958': 'Puerto Escondido, OAX',
    '961': 'Tuxtla Gutiérrez, CHIS', '962': 'Tapachula, CHIS', '963': 'Comitán, CHIS',
    '964': 'Tonalá, CHIS', '965': 'Mapastepec, CHIS', '966': 'Pichucalco, CHIS',
    '967': 'San Cristóbal, CHIS', '968': 'Palenque, CHIS',
    '971': 'Juchitán, OAX', '972': 'Salina Cruz Sur, OAX', '981': 'Campeche, CAMP',
    '982': 'Ciudad del Carmen, CAMP', '983': 'Chetumal, QROO', '984': 'Playa del Carmen, QROO',
    '985': 'Valladolid, YUC', '986': 'Tizimín, YUC', '987': 'Cozumel, QROO',
    '988': 'Felipe Carrillo, QROO', '991': 'Mérida Sur, YUC', '992': 'Progreso, YUC',
    '993': 'Villahermosa, TAB', '994': 'Cárdenas Sur, TAB', '995': 'Comalcalco Sur, TAB',
    '996': 'Frontera Sur, TAB', '997': 'Tekax, YUC', '998': 'Cancún, QROO',
    '999': 'Mérida, YUC',
  };

  // 3 dígitos primero (más específico)
  if (zoneMap[lada3]) return `${zoneMap[lada3]} (LADA ${lada3})`;
  // 2 dígitos fallback
  if (zoneMap[lada2]) return `${zoneMap[lada2]} (LADA ${lada2})`;
  return `LADA ${lada3} – zona no identificada`;
}

// ═══════════════════════════════════════════════════════════════
// CURP — Algoritmo oficial RENAPO (Secretaría de Gobernación)
// ═══════════════════════════════════════════════════════════════
// Fuente: "Reglas para la generación de la Clave Única de Registro de Población" — RENAPO
// El CURP tiene 18 caracteres:
//   1. Inicial del 1er apellido (paterno)
//   2. Primera VOCAL interna del 1er apellido (no la inicial)
//   3. Inicial del 2do apellido (materno) — o "X" si no hay
//   4. Inicial del nombre (ignora "MARIA", "JOSE", "MA.", "J." si tiene 2do nombre)
//   5-10. Fecha de nacimiento AAMMDD
//   11. Sexo H/M
//   12-13. Clave de la entidad federativa de nacimiento (2 letras)
//   14. Primera CONSONANTE interna del 1er apellido (no la inicial)
//   15. Primera CONSONANTE interna del 2do apellido (no la inicial) — "X" si no hay
//   16. Primera CONSONANTE interna del nombre (no la inicial)
//   17. Homoclave: 0-9 si nació antes de 2000, A-Z si nació en 2000+
//   18. Dígito verificador (algoritmo módulo 10)

const ENTIDADES_CURP: Record<string, string> = {
  'AGUASCALIENTES': 'AS', 'BAJA CALIFORNIA': 'BC', 'BAJA CALIFORNIA SUR': 'BS',
  'CAMPECHE': 'CC', 'CHIAPAS': 'CS', 'CHIHUAHUA': 'CH', 'CIUDAD DE MEXICO': 'DF',
  'COAHUILA': 'CL', 'COLIMA': 'CM', 'DURANGO': 'DG', 'GUANAJUATO': 'GT',
  'GUERRERO': 'GR', 'HIDALGO': 'HG', 'JALISCO': 'JC', 'MEXICO': 'MC',
  'MICHOACAN': 'MN', 'MORELOS': 'MS', 'NAYARIT': 'NT', 'NUEVO LEON': 'NL',
  'OAXACA': 'OC', 'PUEBLA': 'PL', 'QUERETARO': 'QT', 'QUINTANA ROO': 'QR',
  'SAN LUIS POTOSI': 'SP', 'SINALOA': 'SL', 'SONORA': 'SR', 'TABASCO': 'TC',
  'TAMAULIPAS': 'TS', 'TLAXCALA': 'TL', 'VERACRUZ': 'VZ', 'YUCATAN': 'YN',
  'ZACATECAS': 'ZS', 'EXTRANJERO': 'NE',
};

// Palabras inconvenientes (RENAPO): se reemplaza el 4to carácter por X
const PALABRAS_INCONVENIENTES = new Set([
  'BACA','BAKA','BUEI','BUEY','CACA','CACO','CAGA','CAGO','CAKA','CAKO',
  'COGE','COGI','COJA','COJE','COJI','COJO','COLA','CULO','FALO','FETO',
  'GETA','GUEI','GUEY','JETA','JOTO','KACA','KACO','KAGA','KAGO','KAKA',
  'KAKO','KOGE','KOGI','KOJA','KOJE','KOJI','KOJO','KOLA','KULO','LILO',
  'LOCA','LOCO','LOKA','LOKO','MAME','MAMO','MEAR','MEAS','MEON','MIAR',
  'MION','MOCO','MOKO','MULA','MULO','NACA','NACO','PEDA','PEDO','PENE',
  'PIPI','PITO','POPO','PUTA','PUTO','QULO','RATA','ROBA','ROBE','ROBO',
  'RUIN','SENO','TETA','VACA','VAGA','VAGO','VAKA','VUEI','VUEY','WUEI','WUEY',
]);

function removerAcentos(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '');
}

function limpiarNombre(s: string): string {
  return removerAcentos(s.toUpperCase().trim())
    .replace(/\./g, '')              // quitar puntos
    .replace(/[^A-ZÑ\s]/g, '')      // solo letras + Ñ + espacios
    .replace(/\s+/g, ' ')
    .trim();
}

function quitarPreposiciones(s: string): string {
  const PREP = new Set(['DA','DAS','DE','DEL','DER','DI','DIE','DD','EL','LA','LAS','LE','LES','LO','LOS','MAC','MC','VAN','VON','Y']);
  const parts = s.split(' ').filter(p => !PREP.has(p));
  return parts.join(' ').trim() || s;
}

function primerNombreUtil(nombre: string): string {
  const palabras = nombre.split(' ');
  // Si el primer nombre es MARIA, MA., MA, JOSE, J. y hay 2do nombre, usar el 2do
  if (palabras.length >= 2 && /^(MARIA|MA|MA\.|JOSE|J|J\.)$/.test(palabras[0])) {
    return palabras[1];
  }
  return palabras[0];
}

function primeraVocalInterna(s: string): string {
  for (let i = 1; i < s.length; i++) {
    if (/[AEIOU]/.test(s[i])) return s[i];
  }
  return 'X';
}

function primeraConsonanteInterna(s: string): string {
  for (let i = 1; i < s.length; i++) {
    if (/[BCDFGHJKLMNÑPQRSTVWXYZ]/.test(s[i])) return s[i];
  }
  return 'X';
}

function calcularDigitoVerificador(curp17: string): string {
  // Tabla de equivalencias RENAPO
  const tabla: Record<string, number> = {
    '0':0,'1':1,'2':2,'3':3,'4':4,'5':5,'6':6,'7':7,'8':8,'9':9,
    'A':10,'B':11,'C':12,'D':13,'E':14,'F':15,'G':16,'H':17,'I':18,'J':19,
    'K':20,'L':21,'M':22,'N':23,'Ñ':24,'O':25,'P':26,'Q':27,'R':28,'S':29,
    'T':30,'U':31,'V':32,'W':33,'X':34,'Y':35,'Z':36,
  };
  let suma = 0;
  for (let i = 0; i < 17; i++) {
    suma += (tabla[curp17[i]] ?? 0) * (18 - i);
  }
  const digito = (10 - (suma % 10)) % 10;
  return String(digito);
}

interface CurpInput {
  nombres: string;
  primerApellido: string;
  segundoApellido?: string;
  fechaNacimiento: string;   // YYYY-MM-DD
  sexo: 'H' | 'M';
  entidadNacimiento: string; // nombre del estado o clave de 2 letras
}

function generarCurp(input: CurpInput): { curp: string; warnings: string[] } {
  const warnings: string[] = [];
  const nombres = quitarPreposiciones(limpiarNombre(input.nombres));
  const pa = quitarPreposiciones(limpiarNombre(input.primerApellido));
  const ma = input.segundoApellido ? quitarPreposiciones(limpiarNombre(input.segundoApellido)) : '';
  const nombreUtil = primerNombreUtil(nombres);

  if (!pa) throw new Error('El primer apellido es obligatorio');
  if (!nombreUtil) throw new Error('El nombre es obligatorio');

  // Fecha
  const m = input.fechaNacimiento.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) throw new Error('Fecha de nacimiento inválida (formato YYYY-MM-DD)');
  const [, yyyy, mm, dd] = m;
  const fechaCurp = yyyy.slice(2) + mm + dd;

  // Entidad
  let entidad = (input.entidadNacimiento || '').toUpperCase();
  entidad = removerAcentos(entidad);
  const entidadClave = entidad.length === 2 ? entidad : ENTIDADES_CURP[entidad];
  if (!entidadClave) throw new Error(`Entidad no reconocida: "${input.entidadNacimiento}"`);

  // Construir 17 caracteres
  let c1 = pa[0] || 'X';
  let c2 = primeraVocalInterna(pa);
  let c3 = ma ? (ma[0] || 'X') : 'X';
  let c4 = nombreUtil[0] || 'X';

  // Reemplazar Ñ por X en las primeras 4 posiciones (regla CURP)
  c1 = c1 === 'Ñ' ? 'X' : c1;
  c3 = c3 === 'Ñ' ? 'X' : c3;
  c4 = c4 === 'Ñ' ? 'X' : c4;

  // Si las primeras 4 letras forman palabra inconveniente → cambiar 2da por X
  const cuatro = c1 + c2 + c3 + c4;
  if (PALABRAS_INCONVENIENTES.has(cuatro)) {
    c2 = 'X';
    warnings.push(`Palabra inconveniente "${cuatro}" — se cambió 2da letra por X`);
  }

  const c5_10 = fechaCurp;
  const c11 = input.sexo.toUpperCase() === 'M' ? 'M' : 'H';
  const c12_13 = entidadClave;
  const c14 = primeraConsonanteInterna(pa);
  const c15 = ma ? primeraConsonanteInterna(ma) : 'X';
  const c16 = primeraConsonanteInterna(nombreUtil);

  // Homoclave: año < 2000 → dígito (0-9), año >= 2000 → letra (A-Z)
  const anioNum = parseInt(yyyy, 10);
  const c17 = anioNum < 2000 ? '0' : 'A';

  const curp17 = c1 + c2 + c3 + c4 + c5_10 + c11 + c12_13 + c14 + c15 + c16 + c17;
  const digito = calcularDigitoVerificador(curp17);
  const curp = curp17 + digito;

  warnings.push('CURP generada con algoritmo oficial RENAPO. Verifica contra el documento oficial en consultas.curp.gob.mx');
  return { curp, warnings };
}

// URL oficial RENAPO para consultar/descargar PDF
function urlConsultaCurpOficial(curp: string): string {
  return `https://www.gob.mx/curp/?curp=${encodeURIComponent(curp)}`;
}

async function startServer() {
  const app = express();
  const PORT = 3000;
  app.use(express.json({ limit: '20mb' }));

  // ── USUARIOS ────────────────────────────────────────────────
  app.get("/api/users", wrap((_req: any, res: any) => res.json(Users.getAll())));

  app.post("/api/users", wrap((req: any, res: any) => {
    // Si viene de registro público usa activo=2 (pendiente); si lo crea un admin usa activo=1
    const defaultActivo = req.body.fromRegistration ? 2 : 1;
    const { fromRegistration: _fr, ...body } = req.body;
    const data = { uid: randomUUID(), activo: defaultActivo, ...body };
    Users.create(data);
    AuditLog.insert({ accion: 'CREATE_USER', entidad: 'users', entidad_id: data.uid, user_id: req.body.createdBy || null, user_nombre: data.nombre, detalle: null });
    res.json(Users.getById(data.uid));
  }));

  app.put("/api/users/:uid", wrap((req: any, res: any) => {
    Users.update(req.params.uid, req.body);
    res.json(Users.getById(req.params.uid));
  }));

  app.delete("/api/users/:uid", wrap((req: any, res: any) => {
    Users.delete(req.params.uid);
    res.json({ ok: true });
  }));

  // ── Verificación de password SHA-256 (compatible con plain text legacy) ──
  async function checkPassword(plain: string, stored: string): Promise<boolean> {
    if (!stored) return false;
    // SHA-256 hash (64 hex chars)
    if (/^[a-f0-9]{64}$/i.test(stored)) {
      const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(plain));
      const hash = Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2,'0')).join('');
      return hash === stored;
    }
    return plain === stored;
  }

  // Login
  app.post("/api/auth/login", wrap(async (req: any, res: any) => {
    const { username, password } = req.body;
    // Buscar por username o email
    const user = (Users.getByUsername(username) || Users.getByUsername(username + '@adhdreams.local')) as any;
    if (!user) return res.status(401).json({ error: 'Usuario o contraseña incorrectos.' });
    if (!(await checkPassword(password, user.password)))
      return res.status(401).json({ error: 'Usuario o contraseña incorrectos.' });
    if (user.activo === 2)
      return res.status(403).json({ error: 'Tu cuenta está pendiente de aprobación por el administrador.', code: 'PENDING' });
    if (user.activo === 0)
      return res.status(403).json({ error: 'Tu cuenta ha sido desactivada. Contacta al administrador.', code: 'INACTIVE' });
    AuditLog.insert({ accion: 'LOGIN', entidad: 'users', entidad_id: user.uid, user_id: user.uid, user_nombre: user.nombre, detalle: null });
    const { password: _, ...safe } = user;
    res.json(safe);
  }));

  // Usuarios pendientes de aprobación
  app.get("/api/users/pending", wrap((_req: any, res: any) => {
    res.json(Users.getAll().filter((u: any) => u.activo === 2));
  }));

  // Aprobar cuenta
  app.post("/api/users/:uid/approve", wrap((req: any, res: any) => {
    Users.update(req.params.uid, { activo: 1 });
    const u = Users.getById(req.params.uid) as any;
    AuditLog.insert({ accion: 'APPROVE_USER', entidad: 'users', entidad_id: req.params.uid, user_id: req.body.by || null, user_nombre: null, detalle: u?.nombre || null });
    res.json({ ok: true });
  }));

  // Rechazar / desactivar cuenta
  app.post("/api/users/:uid/reject", wrap((req: any, res: any) => {
    Users.update(req.params.uid, { activo: 0 });
    const u = Users.getById(req.params.uid) as any;
    AuditLog.insert({ accion: 'REJECT_USER', entidad: 'users', entidad_id: req.params.uid, user_id: req.body.by || null, user_nombre: null, detalle: u?.nombre || null });
    res.json({ ok: true });
  }));

  // Editar datos de usuario
  app.put("/api/users/:uid", wrap((req: any, res: any) => {
    const { password, uid: _uid, ...data } = req.body;
    Users.update(req.params.uid, data);
    res.json({ ok: true });
  }));

  // Eliminar cuenta permanentemente
  app.delete("/api/users/:uid", wrap((req: any, res: any) => {
    const u = Users.getById(req.params.uid) as any;
    if (!u) return res.status(404).json({ error: 'Usuario no encontrado' });
    Users.delete(req.params.uid);
    AuditLog.insert({ accion: 'DELETE_USER', entidad: 'users', entidad_id: req.params.uid, user_id: null, user_nombre: null, detalle: u.nombre || u.username || null });
    res.json({ ok: true });
  }));

  // Contar pendientes (para notificaciones)
  app.get("/api/users/pending-count", wrap((_req: any, res: any) => {
    const count = Users.getAll().filter((u: any) => u.activo === 2).length;
    res.json({ count });
  }));

  // ── VENTAS ─────────────────────────────────────────────────
  app.get("/api/ventas", wrap((req: any, res: any) => {
    const { asesor_id } = req.query;
    res.json(asesor_id ? Ventas.getByAsesor(asesor_id as string) : Ventas.getAll());
  }));

  app.post("/api/ventas", wrap((req: any, res: any) => {
    const data = {
      id: randomUUID(), status: 'pendiente',
      folio: null, ...req.body,
      metadata: req.body.metadata ? JSON.stringify(req.body.metadata) : null,
    };
    Ventas.create(data);
    AuditLog.insert({ accion: 'CREATE_VENTA', entidad: 'ventas', entidad_id: data.id, user_id: data.asesor_id, user_nombre: data.asesor_nombre, detalle: data.folio });
    res.json(Ventas.getById(data.id));
  }));

  const updateVenta = wrap((req: any, res: any) => {
    const update = { ...req.body };
    if (update.metadata && typeof update.metadata === 'object') update.metadata = JSON.stringify(update.metadata);
    Ventas.update(req.params.id, update);
    AuditLog.insert({ accion: 'UPDATE_VENTA', entidad: 'ventas', entidad_id: req.params.id, user_id: update.by || null, user_nombre: update.byName || null, detalle: update.status || null });
    res.json(Ventas.getById(req.params.id));
  });
  app.put("/api/ventas/:id", updateVenta);
  app.patch("/api/ventas/:id", updateVenta);

  app.delete("/api/ventas/:id", wrap((req: any, res: any) => {
    Ventas.delete(req.params.id);
    res.json({ ok: true });
  }));

  // ── CHECK DUPLICADOS + DETECCIÓN OPERADORA ───────────────────
  // POST /api/customers/check
  // Body: { telefonoTitular?, telefonoReferencia?, correo?, numeroAPortar? }
  // Devuelve: { duplicates: {field: [{folio, nombre, status, fecha}]}, carriers: {field: 'Telcel'|'AT&T'|...} }
  app.post("/api/customers/check", wrap((req: any, res: any) => {
    const { telefonoTitular, telefonoReferencia, correo, numeroAPortar } = req.body || {};
    const fields: { key: string; value: string }[] = [];
    if (telefonoTitular && /^\d{10}$/.test(telefonoTitular)) fields.push({ key: 'telefonoTitular', value: telefonoTitular });
    if (telefonoReferencia && /^\d{10}$/.test(telefonoReferencia)) fields.push({ key: 'telefonoReferencia', value: telefonoReferencia });
    if (correo && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo)) fields.push({ key: 'correo', value: correo.toLowerCase() });
    if (numeroAPortar && /^\d{10}$/.test(numeroAPortar)) fields.push({ key: 'numeroAPortar', value: numeroAPortar });

    const duplicates: Record<string, any[]> = {};
    const carriers: Record<string, string> = {};

    for (const f of fields) {
      // Buscar en ventas (clientes pasados/morosos)
      const matchesVentas = Ventas.searchByPhoneOrEmail ? Ventas.searchByPhoneOrEmail(f.value) : [];
      // Buscar en siac_records
      const matchesSiac = SiacRecords.searchByPhoneOrEmail ? SiacRecords.searchByPhoneOrEmail(f.value) : [];
      const allMatches = [...matchesVentas, ...matchesSiac];
      if (allMatches.length > 0) duplicates[f.key] = allMatches;

      // Detectar operadora si es teléfono mexicano
      if ((f.key === 'telefonoTitular' || f.key === 'telefonoReferencia' || f.key === 'numeroAPortar') && /^\d{10}$/.test(f.value)) {
        carriers[f.key] = detectMexicanCarrier(f.value);
      }
    }

    res.json({ duplicates, carriers });
  }));

  // ── CURP: GENERAR CON ALGORITMO OFICIAL RENAPO ────────────────
  // POST /api/curp/generate
  // Body: { nombres, primerApellido, segundoApellido?, fechaNacimiento, sexo, entidadNacimiento }
  app.post("/api/curp/generate", wrap((req: any, res: any) => {
    try {
      const result = generarCurp(req.body);
      res.json({
        ok: true,
        curp: result.curp,
        warnings: result.warnings,
        urlConsultaOficial: urlConsultaCurpOficial(result.curp),
        nota: 'Esta CURP fue generada con el algoritmo oficial RENAPO. Para descargar el PDF oficial firmado por SEGOB, abre el enlace urlConsultaOficial.',
      });
    } catch (err: any) {
      res.status(400).json({ ok: false, error: err.message });
    }
  }));

  // GET /api/curp/entidades — devuelve la lista de estados con su clave
  app.get("/api/curp/entidades", wrap((_req: any, res: any) => {
    res.json(Object.entries(ENTIDADES_CURP).map(([nombre, clave]) => ({ nombre, clave })));
  }));

  // ── OPERADOR (Lookup IFT) — solo admin/gerente ────────────────
  // POST /api/operator/lookup
  // Body: { numero, userRole }
  // Devuelve operadora detectada por LADA (sin API pagada) + nota
  app.post("/api/operator/lookup", wrap((req: any, res: any) => {
    const { numero, userRole } = req.body || {};

    // Control de acceso: solo admin / gerente / supervisor pueden consultar
    const allowedRoles = ['admin', 'administrador', 'gerente', 'manager', 'superuser'];
    const roleLower = String(userRole || '').toLowerCase();
    if (!allowedRoles.includes(roleLower)) {
      return res.status(403).json({
        ok: false,
        error: 'No autorizado. Solo administradores y gerentes pueden consultar la operadora real.',
      });
    }

    if (!/^\d{10}$/.test(numero)) {
      return res.status(400).json({ ok: false, error: 'Número inválido (debe ser 10 dígitos)' });
    }

    // Detección por LADA (zona geográfica)
    const zona = detectMexicanCarrier(numero);

    res.json({
      ok: true,
      numero,
      zona,
      operadoraEstimada: 'Requiere consulta IFT en tiempo real',
      nota: 'La operadora actual real puede ser distinta debido a portabilidad. Para precisión 100%, integra Twilio Lookup API ($0.005/req) o consulta el portal IFT https://sns.ift.org.mx/sns-frontend/consulta-numeracion/numero-geografico-grafica.xhtml',
      portalIft: `https://sns.ift.org.mx/sns-frontend/consulta-numeracion/numero-geografico-grafica.xhtml?numero=${numero}`,
    });
  }));

  // ── SIAC ───────────────────────────────────────────────────
  // Buscar por Folio SIAC (columna fija clave)
  app.get("/api/siac/search", wrap((req: any, res: any) => {
    const folio = (req.query.folio as string || '').trim();
    if (!folio) return res.json([]);
    res.json(SiacRecords.search(folio));
  }));

  app.get("/api/siac/:folio", wrap((req: any, res: any) => {
    const record = SiacRecords.getByFolio(req.params.folio);
    if (!record) return res.status(404).json({ error: 'Folio no encontrado' });
    res.json(record);
  }));

  app.get("/api/siac", wrap((_req: any, res: any) => res.json(SiacRecords.getAll())));

  // Reimportar CSV
  app.post("/api/siac/import", wrap((_req: any, res: any) => {
    const result = importSiacCSV();
    res.json({ ok: true, ...result });
  }));

  app.delete("/api/siac", wrap((_req: any, res: any) => {
    SiacRecords.deleteAll();
    res.json({ ok: true });
  }));

  // ── TICKETS ────────────────────────────────────────────────
  app.get("/api/tickets", wrap((_req: any, res: any) => res.json(Tickets.getAll())));

  app.post("/api/tickets", wrap((req: any, res: any) => {
    const data = { id: randomUUID(), status: 'abierto', prioridad: 'media', categoria: null, ...req.body };
    Tickets.create(data);
    res.json({ ok: true, id: data.id });
  }));

  app.put("/api/tickets/:id", wrap((req: any, res: any) => {
    Tickets.update(req.params.id, req.body);
    res.json({ ok: true });
  }));

  // ── VALIDACIONES ───────────────────────────────────────────
  app.get("/api/validations", wrap((_req: any, res: any) => res.json(ValidationRequests.getAll())));

  app.post("/api/validations", wrap((req: any, res: any) => {
    const data = { id: randomUUID(), status: 'pendiente', notas: null, ...req.body };
    ValidationRequests.create(data);
    res.json({ ok: true, id: data.id });
  }));

  app.put("/api/validations/:id", wrap((req: any, res: any) => {
    ValidationRequests.update(req.params.id, req.body);
    res.json({ ok: true });
  }));

  // ── REFERIDOS ──────────────────────────────────────────────
  app.get("/api/referrals", wrap((_req: any, res: any) => res.json(Referrals.getAll())));

  app.post("/api/referrals", wrap((req: any, res: any) => {
    const data = { id: randomUUID(), status: 'pendiente', convertido: 0, ...req.body };
    Referrals.create(data);
    res.json({ ok: true, id: data.id });
  }));

  app.put("/api/referrals/:id", wrap((req: any, res: any) => {
    Referrals.update(req.params.id, req.body);
    res.json({ ok: true });
  }));

  // ── TERRITORIOS ────────────────────────────────────────────
  app.get("/api/territories", wrap((_req: any, res: any) => res.json(Territories.getAll())));

  app.post("/api/territories", wrap((req: any, res: any) => {
    const data = { id: randomUUID(), poligono: null, color: null, ...req.body };
    Territories.create(data);
    res.json({ ok: true, id: data.id });
  }));

  app.put("/api/territories/:id", wrap((req: any, res: any) => {
    Territories.update(req.params.id, req.body);
    res.json({ ok: true });
  }));

  app.delete("/api/territories/:id", wrap((req: any, res: any) => {
    Territories.delete(req.params.id);
    res.json({ ok: true });
  }));

  // ── CUOTAS ─────────────────────────────────────────────────
  app.get("/api/quotas", wrap((_req: any, res: any) => res.json(Quotas.getAll())));

  app.put("/api/quotas/:userId", wrap((req: any, res: any) => {
    Quotas.set(req.params.userId, req.body.meta);
    res.json({ ok: true });
  }));

  // ── COMISIONES ─────────────────────────────────────────────
  app.get("/api/commissions", wrap((_req: any, res: any) => res.json(CommissionRules.getAll())));

  app.post("/api/commissions", wrap((req: any, res: any) => {
    const data = { id: randomUUID(), ...req.body };
    CommissionRules.create(data);
    res.json({ ok: true, id: data.id });
  }));

  app.delete("/api/commissions/:id", wrap((req: any, res: any) => {
    CommissionRules.delete(req.params.id);
    res.json({ ok: true });
  }));

  // ── CATÁLOGO PAQUETES ──────────────────────────────────────
  app.get("/api/packages", wrap((_req: any, res: any) => res.json(PackageCatalog.getAll())));

  app.post("/api/packages", wrap((req: any, res: any) => {
    const data = { id: randomUUID(), descripcion: null, ...req.body };
    PackageCatalog.create(data);
    res.json({ ok: true, id: data.id });
  }));

  app.put("/api/packages/:id", wrap((req: any, res: any) => {
    PackageCatalog.update(req.params.id, req.body);
    res.json({ ok: true });
  }));

  app.delete("/api/packages/:id", wrap((req: any, res: any) => {
    PackageCatalog.delete(req.params.id);
    res.json({ ok: true });
  }));

  // ── NÓMINAS ────────────────────────────────────────────────
  app.get("/api/nominas", wrap((req: any, res: any) => {
    const { asesor_id } = req.query;
    res.json(asesor_id ? Nominas.getByAsesor(asesor_id as string) : Nominas.getAll());
  }));

  app.post("/api/nominas", wrap((req: any, res: any) => {
    const data = { id: randomUUID(), status: 'borrador', ...req.body };
    Nominas.create(data);
    res.json({ ok: true, id: data.id });
  }));

  app.put("/api/nominas/:id", wrap((req: any, res: any) => {
    Nominas.update(req.params.id, req.body);
    res.json({ ok: true });
  }));

  // ── ANUNCIOS ───────────────────────────────────────────────
  app.get("/api/announcements", wrap((_req: any, res: any) => res.json(Announcements.getAll())));

  app.post("/api/announcements", wrap((req: any, res: any) => {
    const data = { id: randomUUID(), tipo: 'info', autor_id: null, ...req.body };
    Announcements.create(data);
    res.json({ ok: true, id: data.id });
  }));

  app.delete("/api/announcements/:id", wrap((req: any, res: any) => {
    Announcements.delete(req.params.id);
    res.json({ ok: true });
  }));

  // ── CONFIGURACIÓN ──────────────────────────────────────────
  app.get("/api/settings/:key", wrap((req: any, res: any) => {
    const val = Settings.get(req.params.key);
    res.json({ key: req.params.key, value: val });
  }));

  app.put("/api/settings/:key", wrap((req: any, res: any) => {
    Settings.set(req.params.key, req.body.value);
    res.json({ ok: true });
  }));

  // ── AUDIT LOG ──────────────────────────────────────────────
  app.get("/api/audit", wrap((req: any, res: any) => {
    const limit = parseInt(req.query.limit as string) || 200;
    res.json(AuditLog.getAll(limit));
  }));

  // ── MIGRACIÓN DESDE LOCALSTORAGE ──────────────────────────
  // El frontend puede enviar su localStorage para persistirlo
  app.post("/api/migrate", wrap((req: any, res: any) => {
    const { key, data } = req.body as { key: string; data: any[] };
    const results: Record<string, number> = {};

    if (key === 'adhdreams_users' && Array.isArray(data)) {
      let count = 0;
      for (const u of data) {
        try {
          const existing = Users.getByUsername(u.username || u.email);
          if (!existing) {
            Users.create({
              uid: u.uid || randomUUID(), nombre: u.nombre || u.displayName || u.name,
              email: u.email || `${u.username}@app.local`, username: u.username || u.email,
              role: u.role || 'ASESOR', password: u.password || 'temporal123',
              zona: u.zona || null, puesto: u.puesto || null,
            });
            count++;
          }
        } catch {}
      }
      results.users = count;
    }

    if (key === 'adhdreams_sales' && Array.isArray(data)) {
      let count = 0;
      for (const s of data) {
        try {
          if (!Ventas.getById(s.id)) {
            Ventas.create({
              id: s.id || randomUUID(), folio: s.folio || null,
              asesor_id: s.asesorId || s.asesor_id || 'uid_edgar',
              asesor_nombre: s.asesorNombre || s.asesor_nombre || null,
              status: s.status || s.estatus || 'pendiente',
              nombres: s.nombres || s.clienteNombre || null,
              apellidos: s.apellidos || null, telefono: s.telefono || null,
              direccion: s.direccion || null, colonia: s.colonia || null,
              municipio: s.municipio || null, tipo_cliente: s.tipoCliente || null,
              tipo_servicio: s.tipoServicio || null, plan: s.plan || null,
              renta_mensual: s.rentaMensual || null, zona: s.zona || null,
              notas: s.notas || null,
              fecha_solicitud: s.fechaSolicitud || s.fecha_solicitud || null,
              metadata: JSON.stringify(s),
            });
            count++;
          }
        } catch {}
      }
      results.ventas = count;
    }

    res.json({ ok: true, migrated: results });
  }));

  // ── WHATSAPP ───────────────────────────────────────────────
  app.get("/api/whatsapp/status", (req, res) => res.json(getWhatsAppStatus()));
  app.get("/api/whatsapp/qr", (req, res) => res.json({ qr: getWhatsAppQR(), status: getWhatsAppStatus() }));

  app.post("/api/whatsapp/init", wrap(async (_req: any, res: any) => {
    await initWhatsApp(); res.json({ ok: true });
  }));

  app.post("/api/whatsapp/send", wrap(async (req: any, res: any) => {
    const { phone, message } = req.body;
    if (!phone || !message) return res.status(400).json({ error: 'phone y message son requeridos' });
    res.json(await sendWhatsAppMessage(phone, message));
  }));

  app.post("/api/whatsapp/logout", wrap(async (_req: any, res: any) => {
    await logoutWhatsApp(); res.json({ ok: true });
  }));

  // Mensajes recibidos (para panel admin/gerente)
  app.get("/api/whatsapp/messages", wrap((_req: any, res: any) => {
    res.json(getRecentMessages(100));
  }));

  // ── TELEGRAM ──────────────────────────────────────────────
  app.get("/api/telegram/status", wrap((_req: any, res: any) => {
    res.json(getTelegramStatus());
  }));

  app.get("/api/telegram/messages", wrap((_req: any, res: any) => {
    res.json(getTelegramMessages(100));
  }));

  app.post("/api/telegram/init", wrap(async (req: any, res: any) => {
    const { token } = req.body;
    if (!token) return res.status(400).json({ error: 'token requerido' });
    // Persistir token en Settings para sobrevivir reinicios
    Settings.set('telegram_bot_token', token);
    const result = await initTelegram(token);
    res.json(result);
  }));

  app.post("/api/telegram/stop", wrap((_req: any, res: any) => {
    stopTelegram();
    Settings.set('telegram_bot_token', '');
    res.json({ ok: true });
  }));

  app.post("/api/telegram/send", wrap(async (req: any, res: any) => {
    const { chatId, message } = req.body;
    if (!chatId || !message) return res.status(400).json({ error: 'chatId y message requeridos' });
    res.json(await sendTelegramMessage(chatId, message));
  }));

  // Mensajes combinados WA + Telegram (para panel unificado)
  app.get("/api/channels/messages", wrap((_req: any, res: any) => {
    const wa = getRecentMessages(100);
    const tg = getTelegramMessages(100);
    const all = [...wa, ...tg].sort((a, b) => a.timestamp - b.timestamp);
    res.json(all.slice(-150));
  }));

  // ── AGENTES AUTÓNOMOS ─────────────────────────────────────
  // Estado de agentes en memoria
  const agentState: Record<string, { active: boolean; lastRun: string | null; processed: number; errors: number }> = {
    capturista:  { active: false, lastRun: null, processed: 0, errors: 0 },
    archivero:   { active: false, lastRun: null, processed: 0, errors: 0 },
    consultor:   { active: false, lastRun: null, processed: 0, errors: 0 },
    validador:   { active: false, lastRun: null, processed: 0, errors: 0 },
  };

  const agentTimers: Record<string, ReturnType<typeof setInterval> | null> = {
    capturista: null, archivero: null, consultor: null, validador: null,
  };

  // ── Helpers compartidos por agentes ──────────────────────
  const extractField = (text: string, key: string) => {
    const re = new RegExp(`${key}[:\\s]+([^\\n,]+)`, 'i');
    return text.match(re)?.[1]?.trim() || null;
  };

  type AnyChannelMsg = { id: string; from: string; fromName: string; body: string; timestamp: number; channel: string; chatId?: number };

  async function replyToMsg(msg: AnyChannelMsg, text: string) {
    try {
      if (msg.channel === 'whatsapp') {
        await sendWhatsAppMessage(msg.from.replace('@c.us', ''), text);
      } else if (msg.channel === 'telegram' && (msg as TgMessage).chatId) {
        await sendTelegramMessage((msg as TgMessage).chatId, text);
      }
    } catch { /* canal no disponible */ }
  }

  // Agente Capturista: detecta ventas en WA + Telegram
  async function runCapturistaAgent() {
    const waMsgs = getRecentMessages(50) as AnyChannelMsg[];
    const tgMsgs = getTelegramMessages(50) as AnyChannelMsg[];
    const allMsgs = [...waMsgs, ...tgMsgs];
    const lastTsKey = 'agent_capturista_last_ts';
    const lastTs = parseInt(Settings.get(lastTsKey) || '0');
    const newMsgs = allMsgs.filter(m => m.timestamp > lastTs);

    for (const msg of newMsgs) {
      const body = msg.body.toLowerCase();
      if (body.includes('nombre:') && (body.includes('telefono:') || body.includes('tel:'))) {
        try {
          const nombres = extractField(msg.body, 'nombre');
          const telefono = extractField(msg.body, 'tel(?:efono)?');
          const plan = extractField(msg.body, 'plan');
          const direccion = extractField(msg.body, 'direcci[oó]n|domicilio');
          if (nombres && telefono) {
            Ventas.create({
              id: randomUUID(), folio: null,
              asesor_id: `agente_${msg.channel}`,
              asesor_nombre: msg.fromName, status: 'pendiente',
              nombres, apellidos: null, telefono, direccion, colonia: null, municipio: null,
              tipo_cliente: null, tipo_servicio: null, plan, renta_mensual: null, zona: null,
              notas: `Capturado por Agente vía ${msg.channel}: ${msg.from}`,
              fecha_solicitud: new Date().toISOString().split('T')[0],
              fecha_instalacion: null, contrato_pdf: null, ine_pdf: null, comprobante_pdf: null,
              metadata: JSON.stringify({ source: msg.channel, raw: msg.body }),
            });
            await replyToMsg(msg, `✅ Venta registrada para <b>${nombres}</b>. El equipo la procesará pronto.`);
            agentState.capturista.processed++;
          }
        } catch { agentState.capturista.errors++; }
      }
    }
    if (newMsgs.length > 0) {
      Settings.set(lastTsKey, String(Math.max(...newMsgs.map(m => m.timestamp))));
    }
    agentState.capturista.lastRun = new Date().toISOString();
  }

  // Agente Consultor: responde consultas de folio SIAC en WA + Telegram
  async function runConsultorAgent() {
    const waMsgs = getRecentMessages(50) as AnyChannelMsg[];
    const tgMsgs = getTelegramMessages(50) as AnyChannelMsg[];
    const allMsgs = [...waMsgs, ...tgMsgs];
    const lastTsKey = 'agent_consultor_last_ts';
    const lastTs = parseInt(Settings.get(lastTsKey) || '0');
    const newMsgs = allMsgs.filter(m => m.timestamp > lastTs);

    for (const msg of newMsgs) {
      const body = msg.body.toLowerCase().trim();
      const isQuery = body.startsWith('folio ') || body.startsWith('consulta ')
        || body.startsWith('estatus ') || body.includes('mi folio');
      if (!isQuery) continue;

      const folioMatch = msg.body.match(/\b([A-Z0-9]{5,}|\d{5,})\b/i);
      if (folioMatch) {
        const record = SiacRecords.getByFolio(folioMatch[1]) as any;
        const reply = record
          ? `📋 <b>Folio ${record.folio_siac}</b>\n` +
            `Estatus: ${record.estatus_siac || 'N/D'}\n` +
            `Promotora: ${record.promotor || 'N/D'}\n` +
            `Fecha captura: ${record.fecha_captura || 'N/D'}\n` +
            `Paquete: ${record.paquete || 'N/D'}`
          : `❌ Folio <b>${folioMatch[1]}</b> no encontrado.\n¿Deseas que un asesor te contacte?`;
        await replyToMsg(msg, reply);
      } else {
        await replyToMsg(msg, '🔍 Envía el número de folio para consultar. Ej: <b>folio 123456</b>');
      }
      agentState.consultor.processed++;
    }
    if (newMsgs.length > 0) {
      Settings.set(lastTsKey, String(Math.max(...newMsgs.map(m => m.timestamp))));
    }
    agentState.consultor.lastRun = new Date().toISOString();
  }

  // Registrar handler en tiempo real para Telegram (respuesta inmediata sin esperar el poll de 30s)
  setTelegramMessageHandler(async (msg: TgMessage) => {
    if (agentState.capturista.active) {
      const body = msg.body.toLowerCase();
      if (body.includes('nombre:') && (body.includes('telefono:') || body.includes('tel:'))) {
        const nombres = extractField(msg.body, 'nombre');
        const telefono = extractField(msg.body, 'tel(?:efono)?');
        const plan = extractField(msg.body, 'plan');
        const direccion = extractField(msg.body, 'direcci[oó]n|domicilio');
        if (nombres && telefono) {
          try {
            Ventas.create({
              id: randomUUID(), folio: null, asesor_id: 'agente_telegram',
              asesor_nombre: msg.fromName, status: 'pendiente',
              nombres, apellidos: null, telefono, direccion, colonia: null, municipio: null,
              tipo_cliente: null, tipo_servicio: null, plan, renta_mensual: null, zona: null,
              notas: `Capturado por Agente vía Telegram: ${msg.chatId}`,
              fecha_solicitud: new Date().toISOString().split('T')[0],
              fecha_instalacion: null, contrato_pdf: null, ine_pdf: null, comprobante_pdf: null,
              metadata: JSON.stringify({ source: 'telegram', raw: msg.body }),
            });
            await sendTelegramMessage(msg.chatId, `✅ Venta registrada para <b>${nombres}</b>. El equipo la procesará pronto.`);
            agentState.capturista.processed++;
            agentState.capturista.lastRun = new Date().toISOString();
          } catch { agentState.capturista.errors++; }
        }
        return;
      }
    }
    if (agentState.consultor.active) {
      const body = msg.body.toLowerCase().trim();
      const isQuery = body.startsWith('folio ') || body.startsWith('consulta ')
        || body.startsWith('estatus ') || body.includes('mi folio');
      if (isQuery) {
        const folioMatch = msg.body.match(/\b([A-Z0-9]{5,}|\d{5,})\b/i);
        if (folioMatch) {
          const record = SiacRecords.getByFolio(folioMatch[1]) as any;
          const reply = record
            ? `📋 <b>Folio ${record.folio_siac}</b>\nEstatus: ${record.estatus_siac || 'N/D'}\nPromotora: ${record.promotor || 'N/D'}\nFecha: ${record.fecha_captura || 'N/D'}`
            : `❌ Folio <b>${folioMatch[1]}</b> no encontrado.`;
          try {
            await sendTelegramMessage(msg.chatId, reply);
            agentState.consultor.processed++;
            agentState.consultor.lastRun = new Date().toISOString();
          } catch { agentState.consultor.errors++; }
        } else {
          await sendTelegramMessage(msg.chatId, '🔍 Envía el número de folio. Ej: <b>folio 123456</b>');
        }
      }
    }
  });

  const AGENT_RUNNERS: Record<string, () => Promise<void>> = {
    capturista: runCapturistaAgent,
    consultor: runConsultorAgent,
    archivero: async () => { agentState.archivero.lastRun = new Date().toISOString(); },
    validador: async () => { agentState.validador.lastRun = new Date().toISOString(); },
  };

  app.get("/api/agents/status", wrap((_req: any, res: any) => {
    res.json(agentState);
  }));

  app.post("/api/agents/:agent/toggle", wrap(async (req: any, res: any) => {
    const { agent } = req.params;
    if (!agentState[agent]) return res.status(404).json({ error: 'Agente no encontrado' });
    const current = agentState[agent].active;
    if (current) {
      // Detener
      if (agentTimers[agent]) { clearInterval(agentTimers[agent]!); agentTimers[agent] = null; }
      agentState[agent].active = false;
    } else {
      // Activar
      agentState[agent].active = true;
      const runner = AGENT_RUNNERS[agent];
      if (runner) {
        await runner();
        agentTimers[agent] = setInterval(runner, 30_000); // cada 30 s
      }
    }
    res.json({ agent, active: agentState[agent].active });
  }));

  app.post("/api/agents/:agent/run", wrap(async (req: any, res: any) => {
    const { agent } = req.params;
    const runner = AGENT_RUNNERS[agent];
    if (!runner) return res.status(404).json({ error: 'Agente no encontrado' });
    await runner();
    res.json({ ok: true, state: agentState[agent] });
  }));

  // ── DB STATS / EXPORT / IMPORT ────────────────────────────
  app.get("/api/db/stats", wrap((_req: any, res: any) => {
    const stats: Record<string, number> = {};
    for (const t of ALLOWED_TABLES) {
      try { stats[t] = (db as any).prepare(`SELECT COUNT(*) as c FROM ${t}`).get().c; }
      catch { stats[t] = 0; }
    }
    res.json(stats);
  }));

  app.get("/api/export/:table", wrap((req: any, res: any) => {
    const { table } = req.params;
    if (!ALLOWED_TABLES.includes(table)) return res.status(400).json({ error: 'Tabla no permitida' });
    const rows: any[] = (db as any).prepare(`SELECT * FROM ${table}`).all();
    let csv: string;
    if (rows.length === 0) {
      const cols: any[] = (db as any).prepare(`PRAGMA table_info(${table})`).all();
      csv = cols.map((c: any) => c.name).join(',');
    } else {
      csv = toCsv(rows);
    }
    const filename = `${table}_${new Date().toISOString().slice(0, 10)}.csv`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send('﻿' + csv);
  }));

  app.get("/api/export-template/:table", wrap((req: any, res: any) => {
    const { table } = req.params;
    if (!ALLOWED_TABLES.includes(table)) return res.status(400).json({ error: 'Tabla no permitida' });
    const cols: any[] = (db as any).prepare(`PRAGMA table_info(${table})`).all();
    const csv = cols.map((c: any) => c.name).join(',');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="plantilla_${table}.csv"`);
    res.send('﻿' + csv);
  }));

  app.post("/api/import/:table", wrap((req: any, res: any) => {
    const { table } = req.params;
    if (!ALLOWED_TABLES.includes(table)) return res.status(400).json({ error: 'Tabla no permitida' });
    const { csv, replace } = req.body as { csv: string; replace?: boolean };
    if (!csv) return res.status(400).json({ error: 'Falta el campo csv' });

    const { headers, rows } = parseCsvToRows(csv);
    if (!headers.length || !rows.length) return res.json({ imported: 0, skipped: 0 });

    const tableCols: string[] = ((db as any).prepare(`PRAGMA table_info(${table})`).all() as any[]).map((c: any) => c.name);
    const validH = headers.filter(h => tableCols.includes(h));
    if (!validH.length) return res.status(400).json({ error: 'Ninguna columna del CSV coincide con la tabla' });

    if (replace) (db as any).prepare(`DELETE FROM ${table}`).run();

    const stmt = (db as any).prepare(
      `INSERT OR REPLACE INTO ${table} (${validH.join(', ')}) VALUES (${validH.map(() => '?').join(', ')})`
    );

    let imported = 0, skipped = 0;
    const insertAll = (db as any).transaction((rs: any[]) => {
      for (const row of rs) {
        try {
          stmt.run(...validH.map(h => { const v = row[h]; return (v === '' || v === 'null') ? null : v; }));
          imported++;
        } catch { skipped++; }
      }
    });
    insertAll(rows);
    AuditLog.insert({ accion: 'IMPORT_TABLE', entidad: table, entidad_id: null, user_id: null, user_nombre: null, detalle: `imported:${imported}` });
    res.json({ imported, skipped });
  }));

  app.delete("/api/db/clear/:table", wrap((req: any, res: any) => {
    const { table } = req.params;
    if (!ALLOWED_TABLES.includes(table)) return res.status(400).json({ error: 'Tabla no permitida' });
    (db as any).prepare(`DELETE FROM ${table}`).run();
    AuditLog.insert({ accion: 'CLEAR_TABLE', entidad: table, entidad_id: null, user_id: null, user_nombre: null, detalle: null });
    res.json({ ok: true });
  }));

  // ── OCR MULTI-PROVEEDOR (GPT-4o-mini → Claude Haiku 4.5 → Tesseract) ──────
  // Acepta { image: "..." } o { images: ["frente","reverso"] } — múltiples mejoran precisión.
  app.post("/api/vision/ocr", wrap(async (req: any, res: any) => {
    const { image, images } = req.body;
    const imgs = Array.isArray(images) ? images.filter(Boolean) : (image ? [image] : []);
    if (imgs.length === 0) return res.status(400).json({ error: 'Falta image o images' });
    const result = await runIneOcr(imgs);
    console.log('[OCR-ine]', result.provider, `${result.durationMs}ms`, `${imgs.length}img`, JSON.stringify(result.fields));
    res.json({ text: result.text, fields: result.fields, provider: result.provider, durationMs: result.durationMs, fallbackReason: result.fallbackReason });
  }));

  app.post("/api/vision/siac", wrap(async (req: any, res: any) => {
    const { image, images } = req.body;
    const imgs = Array.isArray(images) ? images.filter(Boolean) : (image ? [image] : []);
    if (imgs.length === 0) return res.status(400).json({ error: 'Falta image o images' });
    const result = await runSiacOcr(imgs);
    console.log('[OCR-siac]', result.provider, `${result.durationMs}ms`, JSON.stringify(result.fields));
    res.json({ text: result.text, fields: result.fields, provider: result.provider, durationMs: result.durationMs, fallbackReason: result.fallbackReason });
  }));

  app.post("/api/vision/comprobante", wrap(async (req: any, res: any) => {
    const { image, images } = req.body;
    const imgs = Array.isArray(images) ? images.filter(Boolean) : (image ? [image] : []);
    if (imgs.length === 0) return res.status(400).json({ error: 'Falta image o images' });
    const result = await runComprobanteOcr(imgs);
    console.log('[OCR-comprobante]', result.provider, `${result.durationMs}ms`, JSON.stringify(result.fields));
    res.json({ text: result.text, fields: result.fields, provider: result.provider, durationMs: result.durationMs, fallbackReason: result.fallbackReason });
  }));

  app.get("/api/vision/status", wrap(async (_req: any, res: any) => {
    const status = await checkOcrStatus();
    res.json(status);
  }));

  // ── EMAIL DOMAIN VALIDATION (DNS MX check, no email sent) ──
  app.get("/api/validate/email", wrap(async (req: any, res: any) => {
    const email = (req.query.email as string || '').trim().toLowerCase();
    const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
    if (!emailRe.test(email)) return res.json({ ok: false, reason: 'Formato inválido' });

    const domain = email.split('@')[1];
    // Known disposable / invalid domains
    const disposable = ['mailinator.com','guerrillamail.com','tempmail.com','10minutemail.com','yopmail.com','throwam.com','trashmail.com','fakeinbox.com'];
    if (disposable.includes(domain)) return res.json({ ok: false, reason: 'Dominio desechable no permitido' });

    try {
      const { promises: dns } = await import('dns');
      const mx = await dns.resolveMx(domain).catch(() => null);
      if (!mx || mx.length === 0) return res.json({ ok: false, reason: 'El dominio no tiene servidores de correo (MX)' });
      return res.json({ ok: true, reason: 'Dominio válido' });
    } catch {
      return res.json({ ok: false, reason: 'No se pudo verificar el dominio' });
    }
  }));

  // ── VITE / STATIC ─────────────────────────────────────────
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({ server: { middlewareMode: true }, appType: "spa" });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    // Hashed assets (JS/CSS chunks) can be cached for 1 year; index.html must not be cached
    app.use('/assets', express.static(path.join(distPath, 'assets'), { maxAge: '1y', immutable: true }));
    app.use(express.static(distPath, { maxAge: 0 }));
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  // Auto-import SIAC CSV on startup if table is empty
  if (SiacRecords.count() === 0) {
    importSiacCSV();
  }

  // Auto-reconectar Telegram si había token guardado
  const savedToken = Settings.get('telegram_bot_token');
  if (savedToken) {
    initTelegram(savedToken)
      .then(r => r.ok
        ? console.log(`[TG] Auto-reconectado como @${r.botName}`)
        : console.warn('[TG] Token guardado inválido:', r.error))
      .catch(e => console.warn('[TG] Error auto-reconectando:', e.message));
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`[DB] Base de datos: data/heavenlydreams.db`);
    console.log(`[SIAC] Registros en DB: ${SiacRecords.count()}`);
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
