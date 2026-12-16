'use strict';
const PS_FL_URL = 'https://services9.arcgis.com/Gh9awoU677aKree0/arcgis/rest/services/Florida_Statewide_Cadastral/FeatureServer/0/query';
const PS_NC_URL = 'https://services.nconemap.gov/secure/rest/services/NC1Map_Parcels/MapServer/0/query';
const PS_FL_COUNTIES = ['Alachua','Baker','Bay','Bradford','Brevard','Broward','Calhoun','Charlotte','Citrus','Clay','Collier','Columbia','Miami-Dade','DeSoto','Dixie','Duval','Escambia','Flagler','Franklin','Gadsden','Gilchrist','Glades','Gulf','Hamilton','Hardee','Hendry','Hernando','Highlands','Hillsborough','Holmes','Indian River','Jackson','Jefferson','Lafayette','Lake','Lee','Leon','Levy','Liberty','Madison','Manatee','Marion','Martin','Monroe','Nassau','Okaloosa','Okeechobee','Orange','Osceola','Palm Beach','Pasco','Pinellas','Polk','Putnam','St. Johns','St. Lucie','Santa Rosa','Sarasota','Seminole','Sumter','Suwannee','Taylor','Union','Volusia','Wakulla','Walton','Washington'];
const PS_NC_COUNTIES = ['Alamance','Alexander','Alleghany','Anson','Ashe','Avery','Beaufort','Bertie','Bladen','Brunswick','Buncombe','Burke','Cabarrus','Caldwell','Camden','Carteret','Caswell','Catawba','Chatham','Cherokee','Chowan','Clay','Cleveland','Columbus','Craven','Cumberland','Currituck','Dare','Davidson','Davie','Duplin','Durham','Edgecombe','Forsyth','Franklin','Gaston','Gates','Graham','Granville','Greene','Guilford','Halifax','Harnett','Haywood','Henderson','Hertford','Hoke','Hyde','Iredell','Jackson','Johnston','Jones','Lee','Lenoir','Lincoln','Macon','Madison','Martin','McDowell','Mecklenburg','Mitchell','Montgomery','Moore','Nash','New Hanover','Northampton','Onslow','Orange','Pamlico','Pasquotank','Pender','Perquimans','Person','Pitt','Polk','Randolph','Richmond','Robeson','Rockingham','Rowan','Rutherford','Sampson','Scotland','Stanly','Stokes','Surry','Swain','Transylvania','Tyrrell','Union','Vance','Wake','Warren','Washington','Watauga','Wayne','Wilkes','Wilson','Yadkin','Yancey'];
const PS_FL_TYPES = {sfr: u => u === '001', condo: u => u === '004', mobile: u => u === '002', multi: u => u === '003' || u === '008',
  vacant: u => ['000', '010', '040', '070'].includes(u), commercial: u => u >= '011' && u <= '039'};
const PS_FL_PAGE = 2000;
const PS_FL_MAX_PAGES = 5;
const PS_MAX_RESULTS = 200;
const PS_FL_USE = {'000':'Vacant residential','001':'Single family','002':'Mobile home','003':'Multi-family 10+','004':'Condominium','008':'Multi-family <10','010':'Vacant commercial','040':'Vacant industrial','070':'Vacant institutional'};
// GA and SC have no public statewide parcel layer with owners, so these are county assessor services.
const PS_COUNTY_SOURCES = {
  GA: {
    Chatham: {url: 'https://pub.sagis.org/arcgis/rest/services/OpenData/Parcels/FeatureServer/27/query', id: 'PIN', address: 'PropAddress_Full', city: 'PropAddress_City', zip: 'PropAddress_Zip', owner: 'Owner',
      mail: ['Mailing_Address', 'Mailing_City', 'Mailing_State', 'Mailing_Zip'], mailStreet: 'Mailing_Address', mailState: 'Mailing_State', value: 'FairMarketValue', building: 'FMV_Building', year: 'YearBuilt', use: 'Property_Use', salePrice: 'Sale_Price', saleYear: 'Sale_YY'},
    Cobb: {url: 'https://gis.cobbcounty.gov/gisserver/rest/services/tax/taxassessorsdaily/MapServer/0/query', page: 1000, id: 'PIN', address: 'SITUS_ADDR', owner: 'OWNER_NAM1',
      mail: ['OWNER_ADDR', 'OWNER_CITY', 'OWNER_STAT', 'OWNER_ZIP'], mailStreet: 'OWNER_ADDR', mailState: 'OWNER_STAT', value: 'FMV_TOTAL', building: 'FMV_BLDG', use: 'CLASS'},
    DeKalb: {url: 'https://dcgis.dekalbcountyga.gov/mapping/rest/services/Tax_Parcels_Assessment_View/FeatureServer/2/query', id: 'PARCELID', address: 'SITEADDRESS', city: 'CITY', zip: 'ZIP', owner: 'OWNERNME1',
      mail: ['PSTLADDRESS', 'PSTLCITY', 'PSTLSTATE', 'PSTLZIP5'], mailStreet: 'PSTLADDRESS', mailState: 'PSTLSTATE', value: 'TOTAPR1', building: 'BUILD_VALUE', year: 'RESYRBLT', sqft: 'RESFLRAREA', use: 'CLASSDSCRP'},
    Fulton: {url: 'https://gismaps.fultoncountyga.gov/arcgispub/rest/services/OpenData/Tax_Parcels/MapServer/0/query', id: 'ParcelID', address: 'Address', owner: 'Owner',
      mail: ['OwnerAddr1', 'OwnerAddr2'], mailStreet: 'OwnerAddr1', mailStateFrom: 'OwnerAddr2', use: 'ClassCode'},
    Gwinnett: {url: 'https://gis3.gwinnettcounty.com/mapvis/rest/services/GISDataBrowser/GC_Parcel/MapServer/6/query', id: 'PIN', address: 'LOCADDR', city: 'LOCCITY', zip: 'LOCZIP', owner: 'OWNER1',
      mail: ['MAILADDR', 'MAILCITY', 'MAILSTAT', 'MAILZIP'], mailStreet: 'MAILADDR', mailState: 'MAILSTAT', value: 'TOTVAL1', building: 'DWLGVAL1', use: 'PCDESC'}
  },
  SC: {
    Horry: {url: 'https://www.horrycountysc.gov/parcelapp/rest/services/HorryCountyGISApp/MapServer/24/query', id: 'TMS', owner: 'OwnerName',
      mail: ['OwnerStreet', 'OwnerCity', 'OwnerState', 'OwnerZip'], mailState: 'OwnerState', value: 'MarketProp', building: 'MarketImprv', use: 'LandUseCode', saleDate: 'SaleDate'},
    York: {url: 'https://services1.arcgis.com/2AGLxyiJoNiVHKwq/arcgis/rest/services/Parcels/FeatureServer/0/query', id: 'TAXMAPID', address: 'PropertyAddress', owner: 'Owner1',
      mail: ['MailAddr1', 'MailCity', 'MailState', 'MailZip'], mailStreet: 'MailAddr1', mailState: 'MailState', value: 'AprTotVal', building: 'AprBldgVal', year: 'YearBuilt', sqft: 'FinishedSQFT',
      use: 'LandUseDesc', salePrice: 'SalePrice', saleDate: 'DateSold', homestead: 'HOMESTEAD'}
  }
};
const PS_ESTATE = ['ESTATE','HEIRS','TRUST','DECEASED'];
const PS_CORP = [' LLC',' INC',' CORP',' LTD',' LP',' COMPANY'];
const psSavedKey = 'rdp_saved_searches_v1';
// Freddie Mac PMMS 30-year fixed annual averages (approximate), used only to estimate a remaining loan balance.
const PS_RATES = {1990: 10.1, 1991: 9.3, 1992: 8.4, 1993: 7.3, 1994: 8.4, 1995: 7.9, 1996: 7.8, 1997: 7.6, 1998: 6.9, 1999: 7.4, 2000: 8.1, 2001: 7.0, 2002: 6.5,
  2003: 5.8, 2004: 5.8, 2005: 5.9, 2006: 6.4, 2007: 6.3, 2008: 6.0, 2009: 5.0, 2010: 4.7, 2011: 4.5, 2012: 3.7, 2013: 4.0, 2014: 4.2, 2015: 3.9, 2016: 3.7,
  2017: 4.0, 2018: 4.5, 2019: 3.9, 2020: 3.1, 2021: 3.0, 2022: 5.3, 2023: 6.8, 2024: 6.7, 2025: 6.6};
let psResults = [];
let psActiveSaved = null;
let psMap = null;
let psMarkers = null;
let psLeafletLoading = null;
let psLocationMarker = null;
let psLocating = false;

const psQuote = value => String(value).replaceAll("'", "''");
const psLikeAny = (field, words) => '(' + words.map(word => field + " LIKE '%" + word + "%'").join(' OR ') + ')';

function psForm() {
  const form = new FormData(document.getElementById('psForm'));
  const text = name => String(form.get(name) || '').trim().toUpperCase();
  const num = name => {
    const raw = String(form.get(name) || '').trim();
    if (!raw) return null;
    const value = Number(raw);
    if (!Number.isFinite(value) || value < 0) throw Error('Enter a valid non-negative number.');
    return value;
  };
  return {
    state: form.get('state'), county: form.get('county'), city: text('city'), zip: text('zip'),
    street: text('street'), owner: text('owner'), type: form.get('type'),
    absentee: form.has('absentee'), outOfState: form.has('outOfState'), noHomestead: form.has('noHomestead'),
    estate: form.has('estate'), onList: form.has('onList'), corporate: form.has('corporate'), ownedYears: String(form.get('ownedYears') || ''), minEquity: num('minEquity'),
    minValue: num('minValue'), maxValue: num('maxValue'), maxYear: num('maxYear')
  };
}

function psValidate(c) {
  if (!c.county) throw Error('Select a county.');
  if (!c.city && !c.zip && !c.street && !c.owner) throw Error('Enter a city, ZIP code, street, or owner name to narrow the search.');
  if (c.zip && !/^\d{5}$/.test(c.zip)) throw Error('Enter a five-digit ZIP code.');
  if (c.state === 'FL' && c.street && !c.city && !c.zip && !c.owner) throw Error('Add a city or ZIP code to search by street in Florida.');
  for (const value of [c.city, c.street, c.owner]) {
    if (value && !/^[A-Z0-9 .,'&-]{2,60}$/.test(value)) throw Error('Use letters and numbers only (at least two characters).');
  }
  const source = PS_COUNTY_SOURCES[c.state]?.[c.county];
  if (source) {
    for (const [value, field, label] of [[c.city, source.city, 'City'], [c.zip, source.zip, 'ZIP code'], [c.street, source.address, 'Street']]) {
      if (value && !field) throw Error(label + ' search is not available for ' + c.county + ' County. Search by ' + (source.address ? 'street or ' : '') + 'owner name.');
    }
    if (c.type && c.type !== 'vacant') throw Error('Only the vacant land type filter is available for ' + c.county + ' County.');
  }
  if (c.minValue != null && c.maxValue != null && c.minValue > c.maxValue) throw Error('Minimum value is above the maximum.');
}

function psWhere(c) {
  const w = [];
  if (c.state === 'FL') {
    w.push('CO_NO = ' + (PS_FL_COUNTIES.indexOf(c.county) + 11));
    // The statewide service times out on most filters, so only fast fields go to the server; psMatchFL applies the rest.
    if (c.city) w.push("PHY_CITY = '" + psQuote(c.city) + "'");
    if (c.owner) w.push("OWN_NAME LIKE '" + psQuote(c.owner) + "%'");
  } else {
    w.push("cntyname = '" + psQuote(c.county) + "'");
    if (c.city) w.push("UPPER(scity) = '" + psQuote(c.city) + "'");
    if (c.zip) w.push("szip LIKE '" + c.zip + "%'");
    if (c.street) w.push("UPPER(siteadd) LIKE '%" + psQuote(c.street) + "%'");
    if (c.owner) w.push("UPPER(ownname) LIKE '" + psQuote(c.owner) + "%'");
    if (c.type === 'vacant') w.push('improvval = 0');
    if (c.absentee) w.push('mailadd <> siteadd');
    if (c.outOfState) w.push("NOT (mstate = 'NC' OR mcity LIKE '% NC %' OR mcity LIKE '% NC')");
    if (c.estate) w.push(psLikeAny('UPPER(ownname)', PS_ESTATE));
    if (c.corporate) w.push(psLikeAny('UPPER(ownname)', PS_CORP));
    if (c.ownedYears) w.push('saledate ' + (c.ownedYears === 'lt5' ? '>= ' : '<= ') + "date '" + (new Date().getFullYear() - (c.ownedYears === 'lt5' ? 5 : Number(c.ownedYears))) + "-01-01'");
    if (c.minValue != null) w.push('parval >= ' + c.minValue);
    if (c.maxValue != null) w.push('parval <= ' + c.maxValue);
    if (c.maxYear != null) w.push('structyear > 0 AND structyear <= ' + c.maxYear);
  }
  return w.join(' AND ');
}

function psOwnedMatch(choice, saleYear) {
  if (!choice) return true;
  if (!saleYear) return false;
  const years = new Date().getFullYear() - saleYear;
  return choice === 'lt5' ? years < 5 : years >= Number(choice);
}

// Estimated equity: assume an 80% 30-year loan at the average rate of the purchase year, amortized to today.
// Cash buyers, refinances and second mortgages are unknown, so this is a rough guide until a paid mortgage data source is connected.
function psEquity(p) {
  if (p.data?.equityPercent != null) return {pct: Math.round(p.data.equityPercent), amount: p.data.equity ?? 0, years: p.saleYear ? new Date().getFullYear() - p.saleYear : 0, real: true};
  if (!p.value || !p.saleYear) return null;
  const now = new Date();
  const months = (now.getFullYear() - p.saleYear) * 12 + now.getMonth();
  let balance = 0;
  if (months < 360) {
    if (!p.lastSalePrice) return null;
    const rate = (PS_RATES[p.saleYear] ?? (p.saleYear < 1990 ? 10 : 6.5)) / 1200;
    const loan = p.lastSalePrice * 0.8;
    const growth = (1 + rate) ** 360;
    balance = Math.max(0, loan * (growth - (1 + rate) ** Math.max(0, months)) / (growth - 1));
  }
  const amount = Math.round(p.value - balance);
  return {amount, pct: Math.round(amount / p.value * 100), years: now.getFullYear() - p.saleYear};
}

function psMatchFL(c, p) {
  const owner = p.owner.toUpperCase();
  return (!c.zip || p.zip === c.zip)
    && (!c.street || p.address.toUpperCase().includes(c.street))
    && (!c.type || (p.state === 'FL' ? !PS_FL_TYPES[c.type] || PS_FL_TYPES[c.type](p.useCode || '') : c.type === 'vacant' && p.vacant))
    && (!c.absentee || p.absentee) && (!c.outOfState || p.outOfState) && (!c.noHomestead || p.noHomestead)
    && psOwnedMatch(c.ownedYears, p.saleYear)
    && (c.minEquity == null || (psEquity(p)?.pct ?? -1) >= c.minEquity)
    && (!c.estate || PS_ESTATE.some(word => owner.includes(word)))
    && (!c.corporate || PS_CORP.some(word => owner.includes(word)))
    && (c.minValue == null || (p.value || 0) >= c.minValue)
    && (c.maxValue == null || (p.value || 0) <= c.maxValue)
    && (c.maxYear == null || (p.yearBuilt > 0 && p.yearBuilt <= c.maxYear));
}

const PS_FL_FIELDS = 'PARCEL_ID,CO_NO,PHY_ADDR1,PHY_CITY,PHY_ZIPCD,OWN_NAME,OWN_ADDR1,OWN_ADDR2,OWN_CITY,OWN_STATE,OWN_ZIPCD,JV,JV_HMSTD,TOT_LVG_AR,ACT_YR_BLT,DOR_UC,SALE_PRC1,SALE_YR1,SALE_MO1';
const PS_TILE = 0.015;

async function psZipExtent(zip) {
  const url = 'https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates?' +
    new URLSearchParams({postal: zip, countryCode: 'USA', maxLocations: '1', outFields: 'Region', f: 'json'});
  let hit;
  try {
    const response = await fetch(url, {signal: AbortSignal.timeout(15000)});
    hit = (await response.json()).candidates?.[0];
  } catch {}
  if (!hit?.extent) throw Error('Could not look up that ZIP code. Search by city instead.');
  if (hit.attributes?.Region && hit.attributes.Region !== 'Florida') throw Error('ZIP ' + zip + ' is not in Florida.');
  return hit.extent;
}

// ZIP filters time out on the statewide service, so ZIP searches read small map tiles covering the ZIP and filter locally.
async function psSearchFLZip(c, status) {
  const e = await psZipExtent(c.zip);
  const tiles = [];
  for (let x = e.xmin; x < e.xmax; x += PS_TILE) for (let y = e.ymin; y < e.ymax; y += PS_TILE) tiles.push([x, y, Math.min(x + PS_TILE, e.xmax), Math.min(y + PS_TILE, e.ymax)]);
  const coNo = PS_FL_COUNTIES.indexOf(c.county) + 11;
  const matches = new Map();
  let done = 0;
  const readTile = async tile => {
    for (let page = 0, more = true; page < 3 && more; page++) {
      const data = await psFetch(psUrl('FL', {where: '1=1', geometry: tile.join(','), geometryType: 'esriGeometryEnvelope', inSR: '4326', spatialRel: 'esriSpatialRelIntersects',
        outFields: PS_FL_FIELDS, orderByFields: 'OBJECTID', returnGeometry: 'false', returnCentroid: 'true', resultOffset: String(page * PS_FL_PAGE), resultRecordCount: String(PS_FL_PAGE)}));
      for (const f of data.features) {
        if (f.attributes.CO_NO !== coNo) continue;
        const p = psNormalizeFL(f);
        if ((!c.city || p.city.toUpperCase() === c.city) && (!c.owner || p.owner.toUpperCase().startsWith(c.owner)) && psMatchFL(c, p)) matches.set(p.id, p);
      }
      more = Boolean(data.exceededTransferLimit);
    }
    status.textContent = 'Scanning ZIP ' + c.zip + ' (' + ++done + ' of ' + tiles.length + ' areas)…';
  };
  const queue = [...tiles];
  await Promise.all(Array.from({length: 4}, async () => { while (queue.length) await readTile(queue.shift()); }));
  const features = [...matches.values()].map(p => ({...p, score: psScore(p)})).sort((a, b) => b.score - a.score);
  return {features: features.slice(0, PS_MAX_RESULTS), truncated: features.length > PS_MAX_RESULTS};
}

async function psSearchFL(c, status) {
  if (c.zip) return psSearchFLZip(c, status);
  const where = psWhere(c);
  const matches = [];
  let more = true;
  for (let page = 0; page < PS_FL_MAX_PAGES && more && matches.length < PS_MAX_RESULTS; page++) {
    if (page) status.textContent = 'Scanning more ' + c.county + ' County records (' + (page * PS_FL_PAGE).toLocaleString() + ' checked)…';
    const data = await psFetch(psUrl('FL', {where, outFields: PS_FL_FIELDS,
      orderByFields: 'OBJECTID', returnGeometry: 'false', returnCentroid: 'true', resultOffset: String(page * PS_FL_PAGE), resultRecordCount: String(PS_FL_PAGE)}));
    matches.push(...data.features.map(psNormalizeFL).filter(p => psMatchFL(c, p)));
    more = Boolean(data.exceededTransferLimit);
  }
  return {features: matches.slice(0, PS_MAX_RESULTS), truncated: more || matches.length > PS_MAX_RESULTS};
}

function psCountyWhere(s, c) {
  const w = [s.owner + ' IS NOT NULL'];
  if (c.city) w.push('UPPER(' + s.city + ") = '" + psQuote(c.city) + "'");
  if (c.zip) w.push(s.zip + " LIKE '" + c.zip + "%'");
  if (c.street) w.push('UPPER(' + s.address + ") LIKE '%" + psQuote(c.street) + "%'");
  if (c.owner) w.push('UPPER(' + s.owner + ") LIKE '" + psQuote(c.owner) + "%'");
  return w.join(' AND ');
}

function psNormalizeCounty(state, county, s, f) {
  const a = f.attributes || {};
  const clean = value => String(value ?? '').replace(/\s+/g, ' ').trim();
  const get = key => key ? a[key] : null;
  const num = key => {
    const value = get(key);
    return value === null || value === undefined || value === '' || !Number.isFinite(Number(value)) ? null : Number(value);
  };
  const words = text => new Set(text.toUpperCase().replace(/[^A-Z0-9]+/g, ' ').split(' ').filter(Boolean));
  const parcel = clean(get(s.id));
  const address = clean(get(s.address));
  const mailStreet = clean(get(s.mailStreet));
  const mailState = s.mailState ? clean(get(s.mailState)) : ((clean(get(s.mailStateFrom)).match(/\s([A-Z]{2})\s+\d{5}/) || [])[1] || '');
  const sold = s.saleDate && get(s.saleDate) ? new Date(get(s.saleDate)) : null;
  const saleYear = sold ? sold.getUTCFullYear() : num(s.saleYear);
  const ring = f.geometry?.rings?.[0] || [];
  const site = words(address);
  const p = {
    id: state + '-' + county + '-' + parcel, state, county, parcelId: parcel,
    address: address || 'Parcel ' + parcel, city: clean(get(s.city)), zip: clean(get(s.zip)).slice(0, 5),
    owner: clean(get(s.owner)) || 'Unknown', mail: s.mail.map(key => clean(a[key])).filter(Boolean).join(', '), mailState,
    value: num(s.value) || null, sqft: num(s.sqft) || null, yearBuilt: num(s.year) || null, use: clean(get(s.use)) || 'Use unknown',
    lastSalePrice: num(s.salePrice) || null, lastSale: sold ? sold.toISOString().slice(0, 10) : (saleYear ? String(saleYear) : ''),
    lat: ring.length ? ring.reduce((sum, point) => sum + point[1], 0) / ring.length : undefined,
    lng: ring.length ? ring.reduce((sum, point) => sum + point[0], 0) / ring.length : undefined,
    absentee: Boolean(address && mailStreet && [...words(mailStreet)].some(word => !site.has(word))),
    outOfState: Boolean(mailState && mailState !== state),
    noHomestead: s.homestead ? get(s.homestead) !== 'Y' : false,
    vacant: num(s.building) === 0, saleYear: saleYear || null
  };
  p.source = s.url + '?' + new URLSearchParams({f: 'json', where: s.id + " = '" + psQuote(get(s.id)) + "'", outFields: '*', returnGeometry: 'false'});
  return p;
}

const psCountyFields = s => [...new Set([s.id, s.address, s.city, s.zip, s.owner, ...s.mail, s.mailStreet, s.mailState, s.mailStateFrom, s.value, s.building, s.year, s.sqft, s.use, s.salePrice, s.saleDate, s.saleYear, s.homestead].filter(Boolean))].join(',');

async function psSearchCounty(c, status) {
  const s = PS_COUNTY_SOURCES[c.state][c.county];
  const size = s.page || 2000;
  const matches = [];
  let more = true;
  for (let page = 0; page < 3 && more && matches.length < PS_MAX_RESULTS; page++) {
    if (page) status.textContent = 'Scanning more ' + c.county + ' County records (' + (page * size).toLocaleString() + ' checked)…';
    const data = await psFetch(s.url + '?' + new URLSearchParams({f: 'json', where: psCountyWhere(s, c), outFields: psCountyFields(s),
      orderByFields: 'OBJECTID', returnGeometry: 'true', outSR: '4326', maxAllowableOffset: '0.0001', resultOffset: String(page * size), resultRecordCount: String(size)}));
    matches.push(...data.features.map(f => psNormalizeCounty(c.state, c.county, s, f)).filter(p => psMatchFL(c, p)));
    more = Boolean(data.exceededTransferLimit);
  }
  return {features: matches.slice(0, PS_MAX_RESULTS), truncated: more || matches.length > PS_MAX_RESULTS};
}

async function psOwnerLookup(county, parcelId, ownerName) {
  const base = county.replace(/, [A-Z]{2}$/, '');
  const all = String(ownerName || '').toUpperCase().replace(/[^A-Z0-9&' -]/g, ' ').split(/\s+/).filter(Boolean);
  const cut = all.findIndex(word => /\d/.test(word));
  const kept = cut < 0 ? all : all.slice(0, cut);
  const and = kept.findIndex(w => w === 'AND' || w === '&');
  const words = and > 0 ? kept.slice(0, and) : kept;
  const long = words.filter(w => w.length > 1 && !/^(JR|SR|II|III|IV|ETAL|ET|AL|EST|ESTATE|OF|THE|HEIRS|LIFE|TR|TRUSTEE|DECEASED|DEC|MRS?|DR)$/.test(w));
  const required = long.length >= 2 ? [...new Set([long[0], long.at(-1)])] : [];
  const names = required;
  const like = field => '(' + names.map(w => field + " LIKE '" + psQuote(w) + " %'").join(' OR ') + ')' + required.map(w => ' AND ' + field + " LIKE '%" + psQuote(w) + "%'").join('');
  const sameName = p => { const own = String(p.owner || '').toUpperCase().split(/[^A-Z0-9&']+/); return required.every(w => own.includes(w)); };
  const parcels = parcelId ? [...new Set([parcelId, parcelId.replace(/[^A-Za-z0-9]/g, ''), parcelId.replace(/^R/, '')])] : [];
  let query, idWhere, nameWhere, statewide = null;
  const countyState = (county.match(/, (GA|SC)$/) || [])[1];
  if (countyState) {
    const s = PS_COUNTY_SOURCES[countyState][base];
    if (!s) return {supported: false, parcel: null, matches: []};
    const fields = [...new Set([s.id, s.address, s.city, s.zip, s.owner, ...s.mail].filter(Boolean))].join(',');
    query = where => psFetch(s.url + '?' + new URLSearchParams({f: 'json', where, outFields: fields, returnGeometry: 'false', resultRecordCount: '10'}))
      .then(data => data.features.map(f => psNormalizeCounty(countyState, base, s, f)));
    idWhere = id => s.id + " = '" + psQuote(id) + "'";
    nameWhere = like('UPPER(' + s.owner + ')');
  } else {
    const index = PS_FL_COUNTIES.indexOf(base);
    if (index < 0) return {supported: false, parcel: null, matches: []};
    const co = ' AND CO_NO = ' + (index + 11);
    statewide = where => psFetch(psUrl('FL', {where, outFields: PS_FL_FIELDS, returnGeometry: 'false', resultRecordCount: '10'})).then(data => data.features.map(psNormalizeFL));
    query = where => statewide(where + co);
    idWhere = id => "PARCEL_ID = '" + psQuote(id) + "'";
    nameWhere = like('OWN_NAME');
  }
  let parcel = null;
  for (const id of parcels) {
    [parcel] = await query(idWhere(id));
    if (parcel) break;
  }
  let matches = names.length ? (await query(nameWhere)).filter(p => p.parcelId !== parcel?.parcelId && sameName(p)) : [];
  let wider = false;
  if (!matches.length && names.length && statewide) {
    matches = (await statewide(nameWhere)).filter(p => p.parcelId !== parcel?.parcelId && sameName(p));
    wider = true;
  }
  return {supported: true, parcel: parcel || null, matches, wider};
}

function psUrl(state, params) {
  const base = state === 'FL' ? PS_FL_URL : PS_NC_URL;
  return base + '?' + new URLSearchParams({f: 'json', outSR: '4326', ...params});
}

const PS_DIRECTIONS = new Set(['N', 'S', 'E', 'W', 'NE', 'NW', 'SE', 'SW', 'NORTH', 'SOUTH', 'EAST', 'WEST']);
function psStreetKey(street) {
  const words = String(street || '').toUpperCase().split(',')[0].split(/[^A-Z0-9]+/).filter(Boolean);
  if (!/^\d+$/.test(words[0] || '')) return '';
  const name = words.slice(1).find(w => !PS_DIRECTIONS.has(w));
  return name ? words[0] + ' ' + name : '';
}
const psParcelKey = id => String(id || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const psZipOf = text => (String(text || '').match(/\b(\d{5})(?:-\d{4})?\s*$/) || [])[1] || '';

// Other distress lists already loaded in the app, keyed by parcel ID and by house number + street name.
function psDistressIndex() {
  const byParcel = new Map(), byStreet = new Map();
  const add = (map, key, entry) => { if (key) map.set(key, [...(map.get(key) || []), entry]); };
  for (const [county, result] of Object.entries((typeof countyDiscovery !== 'undefined' && countyDiscovery?.foreclosureSales) || {})) {
    if (result.status !== 'ok') continue;
    for (const r of result.records || []) {
      if (r.dropped) continue;
      const entry = {label: 'Foreclosure sale ' + (r.saleDate || 'scheduled'), points: 30, zip: psZipOf(r.address)};
      add(byParcel, psParcelKey(r.parcelId), entry);
      add(byStreet, psStreetKey(r.address), entry);
    }
  }
  const filings = (typeof privateLists !== 'undefined' && privateLists?.filings) || {};
  for (const lists of Object.values(filings)) {
    for (const [kind, label, points] of [['preforeclosure', 'Pre-foreclosure filed', 30], ['probate', 'Probate estate', 25]]) {
      if (lists?.[kind]?.status !== 'ok') continue;
      for (const r of lists[kind].records || []) {
        if (r.property) add(byStreet, psStreetKey(r.property.street), {label: label + (r.filed ? ' ' + r.filed : ''), points, zip: r.property.zip || ''});
      }
    }
  }
  return {byParcel, byStreet};
}

function psDistressLists(p, index) {
  const zip = String(p.zip || '').slice(0, 5);
  const found = [...(index.byParcel.get(psParcelKey(p.parcelId)) || []),
    ...(index.byStreet.get(psStreetKey(p.address)) || []).filter(e => !e.zip || !zip || e.zip === zip)];
  return [...new Map(found.map(e => [e.label.split(' ')[0], e])).values()];
}

function psFlags(p) {
  const flags = (p.lists || []).map(e => [e.label, e.points]);
  const owner = String(p.owner || '').toUpperCase();
  if (p.absentee) flags.push(['Absentee owner', 20]);
  if (p.outOfState) flags.push(['Out-of-state owner', 15]);
  if (p.noHomestead) flags.push(['No homestead exemption', 10]);
  if (PS_ESTATE.some(word => owner.includes(word))) flags.push(['Estate / trust / heirs', 25]);
  if (p.vacant) flags.push(['Vacant land', 10]);
  const equity = psEquity(p);
  if (equity?.pct >= 50) flags.push(['Est. equity ' + equity.pct + '%', 15]);
  else if (!equity && p.saleYear && new Date().getFullYear() - p.saleYear >= 15) flags.push(['Owned 15+ years', 15]);
  if (PS_CORP.some(word => owner.includes(word))) flags.push(['Company owner', 0]);
  return flags;
}

function psNormalizeFL(f) {
  const a = f.attributes || {};
  const point = f.centroid || {};
  const mail = [a.OWN_ADDR1, a.OWN_ADDR2, a.OWN_CITY, a.OWN_STATE, a.OWN_ZIPCD].map(v => String(v ?? '').trim()).filter(Boolean).join(', ');
  const p = {
    id: 'FL-' + a.PARCEL_ID, state: 'FL', county: PS_FL_COUNTIES[a.CO_NO - 11] || '', parcelId: a.PARCEL_ID,
    address: a.PHY_ADDR1 || 'Parcel ' + a.PARCEL_ID, city: a.PHY_CITY || '', zip: a.PHY_ZIPCD ? String(a.PHY_ZIPCD) : '',
    owner: a.OWN_NAME || 'Unknown', mail, mailState: a.OWN_STATE || '',
    value: a.JV || null, sqft: a.TOT_LVG_AR || null, yearBuilt: a.ACT_YR_BLT || null,
    use: PS_FL_USE[a.DOR_UC] || ('Use code ' + (a.DOR_UC || 'unknown')), useCode: a.DOR_UC,
    lastSalePrice: a.SALE_PRC1 || null, lastSale: a.SALE_YR1 ? a.SALE_YR1 + (a.SALE_MO1 ? '-' + String(a.SALE_MO1).padStart(2, '0') : '') : '',
    lat: point.y, lng: point.x,
    absentee: Boolean(a.OWN_ADDR1 && a.PHY_ADDR1 && a.OWN_ADDR1.trim() !== a.PHY_ADDR1.trim()),
    outOfState: Boolean(a.OWN_STATE && a.OWN_STATE !== 'FL'),
    noHomestead: !a.JV_HMSTD, vacant: ['000', '010', '040', '070'].includes(a.DOR_UC),
    saleYear: a.SALE_YR1 || null
  };
  p.source = psUrl('FL', {where: "PARCEL_ID = '" + psQuote(a.PARCEL_ID) + "' AND CO_NO = " + a.CO_NO, outFields: '*', returnGeometry: 'false'});
  return p;
}

function psNormalizeNC(f) {
  const a = f.attributes || {};
  const g = f.geometry || {};
  const mailState = a.mstate || ((String(a.mcity || '').match(/\s([A-Z]{2})(?:\s+\d{5}(?:-\d{4})?)?$/) || [])[1] || '');
  const sold = a.saledate ? new Date(a.saledate) : null;
  const p = {
    id: 'NC-' + a.cntyname + '-' + a.parno, state: 'NC', county: a.cntyname || '', parcelId: a.parno,
    address: a.siteadd || 'Parcel ' + a.parno, city: a.scity || '', zip: a.szip || '',
    owner: a.ownname || 'Unknown', mail: [a.mailadd, a.mcity, a.mstate, a.mzip].map(v => String(v ?? '').trim()).filter(Boolean).join(', '), mailState,
    value: a.parval || null, sqft: null, yearBuilt: a.structyear || null, use: a.parusedesc || 'Use unknown',
    lastSalePrice: null, lastSale: sold ? sold.toISOString().slice(0, 10) : '',
    lat: g.y, lng: g.x,
    absentee: Boolean(a.mailadd && a.siteadd && a.mailadd.trim() !== a.siteadd.trim()),
    outOfState: Boolean(mailState && mailState !== 'NC'), noHomestead: false,
    vacant: a.improvval === 0, saleYear: sold ? sold.getUTCFullYear() : null
  };
  p.source = psUrl('NC', {where: "cntyname = '" + psQuote(a.cntyname) + "' AND parno = '" + psQuote(a.parno) + "'", outFields: '*', returnGeometry: 'false'});
  return p;
}

function psScore(p) {
  return Math.min(100, psFlags(p).reduce((sum, [, points]) => sum + points, 0));
}

async function psFetch(url, attempts = 2) {
  let response;
  try {
    response = await fetch(url, {signal: AbortSignal.timeout(30000)});
  } catch {
    if (attempts > 1) return psFetch(url, attempts - 1);
    throw Error('The property records service did not respond. Narrow the search and try again.');
  }
  if (!response.ok) throw Error('Property records could not be retrieved. Try again.');
  const data = await response.json();
  if (data.error || !Array.isArray(data.features)) throw Error('The records service could not run this search. Narrow it with a city or ZIP code and try again.');
  return data;
}

async function psSearch(event) {
  if(!requireWorkspace()){event?.preventDefault();return;}
  event?.preventDefault();
  const savedName = event ? null : psActiveSaved;
  psActiveSaved = null;
  const status = document.getElementById('psStatus');
  const button = document.querySelector('#psForm button[type=submit]');
  if (button.disabled) return;
  try {
    const c = psForm();
    psValidate(c);
    button.disabled = true;
    status.textContent = 'Searching ' + c.county + ' County records…';
    let found;
    if (c.state === 'FL') {
      found = await psSearchFL(c, status);
    } else if (PS_COUNTY_SOURCES[c.state]) {
      found = await psSearchCounty(c, status);
    } else {
      const data = await psFetch(psUrl('NC', {where: psWhere(c), outFields: 'parno,cntyname,siteadd,scity,szip,ownname,mailadd,mcity,mstate,mzip,parval,improvval,structyear,parusedesc,saledate', returnGeometry: 'true', resultRecordCount: String(PS_MAX_RESULTS)}));
      found = {features: data.features.map(psNormalizeNC), truncated: Boolean(data.exceededTransferLimit)};
    }
    const seen = new Set();
    const distress = psDistressIndex();
    psResults = found.features
      .filter(p => p.parcelId && !seen.has(p.id) && seen.add(p.id))
      .map(p => ({...p, lists: psDistressLists(p, distress)}))
      .filter(p => !c.onList || p.lists.length)
      .map(p => ({...p, score: psScore(p)}))
      .sort((a, b) => b.score - a.score);
    const newNote = savedName ? psMarkNew(savedName) : '';
    psRender();
    status.textContent = (psResults.length
      ? 'Found ' + psResults.length + ' properties' + (found.truncated ? ' (first ' + PS_MAX_RESULTS + ' shown — add filters to narrow).' : '.') + ' Ranked by opportunity signals.'
      : 'No matching properties found.') + newNote;
  } catch (error) {
    status.textContent = error.message;
  } finally {
    button.disabled = false;
  }
}

// Public appraiser sites from Florida DOR Local Officials county directory.
const PS_FL_OFFICIAL_SITES = {
  "Alachua": "http://www.acpafl.org/",
  "Baker": "http://www.bakerpa.com/",
  "Bay": "https://baypa.net/",
  "Bradford": "http://www.bradfordappraiser.com/",
  "Brevard": "https://www.bcpao.us/",
  "Broward": "http://www.bcpa.net",
  "Calhoun": "http://www.qpublic.net/calhoun/",
  "Charlotte": "https://www.ccappraiser.com/",
  "Citrus": "https://www.citruspa.org/_dnn/",
  "Clay": "http://www.ccpao.com/",
  "Collier": "http://www.collierappraiser.com/",
  "Columbia": "http://columbia.floridapa.com/",
  "DeSoto": "http://www.desotopa.com/",
  "Dixie": "http://www.qpublic.net/dixie/",
  "Duval": "http://www.coj.net/Departments/Property-Appraiser.aspx",
  "Escambia": "http://www.escpa.org",
  "Flagler": "http://www.flaglerpa.com/",
  "Franklin": "http://www.qpublic.net/franklin/",
  "Gadsden": "https://gadsdenpa.com/",
  "Gilchrist": "https://www.qpublic.net/fl/gilchrist/",
  "Glades": "http://www.gladesflpa.com/",
  "Gulf": "http://www.qpublic.net/gulf/",
  "Hamilton": "http://www.hamiltonpa.com/",
  "Hardee": "http://www.qpublic.net/hardee/",
  "Hendry": "http://www.hendryprop.com/",
  "Hernando": "https://hernandocountypa-florida.us/",
  "Highlands": "http://www.hcpao.org",
  "Hillsborough": "http://www.hcpafl.org",
  "Holmes": "http://www.qpublic.net/holmes/",
  "Indian River": "http://www.ircpa.org/",
  "Jackson": "http://www.qpublic.net/jackson/",
  "Jefferson": "http://www.JeffersonPA.net",
  "Lafayette": "http://www.lafayettepa.com/",
  "Lake": "http://www.lakecopropappr.com/",
  "Lee": "http://www.leepa.org/",
  "Leon": "http://www.leonpa.org/",
  "Levy": "http://www.qpublic.net/fl/levy/",
  "Liberty": "http://www.qpublic.net/liberty/",
  "Madison": "http://www.madisonpa.com",
  "Manatee": "http://www.manateepao.com/",
  "Marion": "http://www.pa.marion.fl.us/",
  "Martin": "http://www.pa.martin.fl.us/",
  "Miami-Dade": "http://www.miamidade.gov/pa/",
  "Monroe": "http://qpublic.net/monroe/",
  "Nassau": "https://ncpafl.com/",
  "Okaloosa": "http://www.okaloosapa.com/",
  "Okeechobee": "http://www.okeechobeepa.com/",
  "Orange": "https://ocpaweb.ocpafl.org/",
  "Osceola": "http://www.property-appraiser.org/",
  "Palm Beach": "http://www.co.palm-beach.fl.us/papa/index.htm",
  "Pasco": "http://www.pascopa.com/",
  "Pinellas": "https://www.pcpao.gov/",
  "Polk": "https://www.polkflpa.gov/default.aspx?cookie_test=true",
  "Putnam": "https://pa.putnam-fl.com/",
  "Santa Rosa": "https://srcpa.gov",
  "Sarasota": "http://www.SC-PA.com",
  "Seminole": "http://www.scpafl.org/",
  "St. Johns": "http://www.sjcpa.us",
  "St. Lucie": "http://www.paslc.org/",
  "Sumter": "http://www.SumterPA.com",
  "Suwannee": "http://www.suwanneepa.com/",
  "Taylor": "https://qpublic.net/fl/taylor/",
  "Union": "http://union.floridapa.com",
  "Volusia": "https://vcpa.vcgov.org/#gsc.tab=0",
  "Wakulla": "https://mywakullapa.com/",
  "Walton": "http://www.waltonpa.com/",
  "Washington": "http://www.qpublic.net/washington/"
};

// Keep machine-readable sources for provenance; send people to public records pages.
function psOfficialRecord(p) {
  const county = String(p.county || '').replace(/ County$/i, '').trim();
  const parcel = String(p.parcelId || '').trim();
  if (p.state === 'FL') {
    if (county === 'Polk') return parcel
      ? 'https://www.polkpa.org/CamaDisplay.aspx?parcelid=' + encodeURIComponent(parcel.replace(/[-\s]/g, ''))
      : 'https://www.polkpa.org/';
    if (county === 'Pinellas') return 'https://www.pcpao.gov/quick-search';
    if (county === 'Hillsborough') return 'https://www.hcpafl.org/';
    return PS_FL_OFFICIAL_SITES[county] || 'https://floridarevenue.com/property/Pages/LocalOfficials.aspx';
  }
  // Reuse a human-readable county link when supplied, never a GIS/JSON endpoint.
  try {
    const url = new URL(p.source);
    if (url.protocol === 'https:' && !/arcgis|\/(?:rest|FeatureServer|MapServer)(?:\/|$)|[?&]f=(?:p?json)|\.json(?:$|[?#])/i.test(url.href)) return url.href;
  } catch {}
  if (p.state === 'GA') return 'https://dor.georgia.gov/county-property-tax-facts';
  if (p.state === 'NC') return 'https://www.ncdor.gov/taxes-forms/property-tax/property-tax-counties';
  return 'https://dor.sc.gov/tax/property';
}

function psCard(p, index) {
  const flags = psFlags(p).map(([label]) => `<span class="pill warm">${escapeHtml(label)}</span>`).join(' ');
  const facts = [p.city, p.zip, p.use, p.value ? 'Value ' + fmt(p.value) : '', p.sqft ? p.sqft.toLocaleString() + ' sq ft' : '',
    p.yearBuilt ? 'Built ' + p.yearBuilt : '', p.lastSale ? 'Last sale ' + p.lastSale + (p.lastSalePrice ? ' for ' + fmt(p.lastSalePrice) : '') : ''].filter(Boolean);
  const equity = psEquity(p);
  if (equity) facts.push('Est. equity ' + fmt(equity.amount) + ' (' + equity.pct + '%, owned ' + equity.years + ' yrs)');
  return `<article class="lead" id="psCard${index}"><strong>${escapeHtml(p.address)}</strong> ${p.meters != null ? '<span class="pill cold">' + p.meters + ' m away</span> ' : ''}${p.isNew ? '<span class="pill hot">New</span> ' : ''}<span class="pill ${p.score >= 40 ? 'hot' : p.score >= 20 ? 'warm' : 'cold'}">Opportunity ${p.score}/100</span>
  <div class="small">${escapeHtml(facts.join(' · '))}</div>
  <div class="small">Owner: ${escapeHtml(p.owner)}${p.mail ? ' · Mailing: ' + escapeHtml(p.mail) : ''}</div>
  <div>${flags}</div>
  <div class="small">${escapeHtml(p.county || '')}, ${escapeHtml(p.state || '')} · Parcel ${escapeHtml(p.parcelId || 'Not recorded')}</div>
  <div class="ps-property-actions"><button type="button" onclick="psSaveLead(${index})">Save as lead</button>${p.state === 'FL' ? `<button type="button" onclick="psComps(${index})">Comps &amp; value</button>` : ''}<button type="button" onclick="psPropertyData(${index})">Mortgage &amp; equity (paid)</button><button type="button" onclick="psDealOpen(${index})">Deal calculator</button><a class="ps-official-record" href="${escapeHtml(psOfficialRecord(p))}" target="_blank" rel="noopener noreferrer">Official record ↗</a></div>
  <div id="psComps${index}"></div><div class="small" id="psData${index}">${p.data ? escapeHtml(psDataText(p.data)) : ''}</div><div id="psDeal${index}"></div></article>`;
}

function psDataText(d) {
  if (!d) return 'BatchData has no record for this address.';
  const money = v => (v == null ? '?' : fmt(v));
  const loans = d.loans.map(l => [l.lender || 'Lender unknown', l.type, l.recorded && 'recorded ' + l.recorded, l.balance != null && 'est. balance ' + fmt(l.balance), l.rate != null && l.rate + '%', l.payment != null && fmt(l.payment) + '/mo'].filter(Boolean).join(', '));
  return ['BatchData: value ' + money(d.value) + (d.low && d.high ? ' (' + fmt(d.low) + '–' + fmt(d.high) + ')' : ''),
    'open loans ' + (d.openLoans ?? 0) + (d.openBalance ? ', est. owed ' + fmt(d.openBalance) : ''),
    'equity ' + money(d.equity) + (d.equityPercent != null ? ' (' + d.equityPercent + '%)' : ''),
    d.lastSalePrice ? 'last sale ' + fmt(d.lastSalePrice) + (d.lastSaleDate ? ' on ' + d.lastSaleDate : '') : '',
    d.involuntaryLiens ? 'has liens or judgments' : '', d.foreclosure ? 'foreclosure record on file' : '',
    d.salePropensity ? 'likely to sell: ' + d.salePropensity : '', ...loans].filter(Boolean).join(' · ');
}

async function psPropertyData(index) {
  if(!requireWorkspace())return;
  const p = psResults[index];
  const out = document.getElementById('psData' + index);
  if (!p || !out) return;
  try {
    if (typeof cloudSession === 'undefined' || !cloudSession) throw Error('Sign in under Settings first.');
    if (!p.city || /^Parcel /.test(p.address)) throw Error('This record has no street address and city to look up.');
    if (!confirm('Get mortgage, lien and equity estimates for ' + p.address + '? This request may use one lookup allowance or purchased credit, including an unsuccessful attempt. A matching cached result is reused without a new provider request. An uncertain request is not retried automatically. These estimates do not establish title or claim priority.')) return;
    out.textContent = 'Looking up…';
    await cloudRefresh();
    const response = await fetch(CLOUD_URL + '/functions/v1/property-data', {method: 'POST', headers: {apikey: CLOUD_KEY, Authorization: 'Bearer ' + cloudSession.access_token, 'Content-Type': 'application/json'},
      body: JSON.stringify({street: p.address, city: p.city, state: p.state, ...(/^\d{5}/.test(p.zip || '') ? {zip: String(p.zip).slice(0, 5)} : {})})});
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw Error(data.error || 'Lookup failed.');
    p.data = data.summary;
    out.textContent = psDataText(p.data);
  } catch (error) { out.textContent = error.message; }
}

const PS_DEAL_FIELDS = [['arv', 'After-repair value (ARV) $'], ['repairs', 'Repairs $'], ['fee', 'Your wholesale fee $'], ['owed', 'Owed on the property $'],
  ['rent', 'Monthly rent $'], ['taxes', 'Yearly taxes and insurance $'], ['rate', 'Loan rate %'], ['down', 'Down payment %']];

// Wholesale (70% rule) and buy-and-hold numbers for one property. Estimates only.
function psDeal(d) {
  const arv = Math.max(0, +d.arv || 0), repairs = Math.max(0, +d.repairs || 0), fee = Math.max(0, +d.fee || 0), owed = Math.max(0, +d.owed || 0);
  const maxOffer = Math.round(arv * 0.7 - repairs - fee);
  const price = Math.max(0, maxOffer + fee);
  const loan = price * (1 - Math.min(100, Math.max(0, +d.down || 0)) / 100), r = (+d.rate || 0) / 1200;
  const payment = loan ? Math.round(r ? loan * r / (1 - (1 + r) ** -360) : loan / 360) : 0;
  const rent = Math.max(0, +d.rent || 0);
  const expenses = Math.round(rent * 0.2 + Math.max(0, +d.taxes || 0) / 12);
  const cashFlow = rent - expenses - payment;
  const cash = price - loan + repairs;
  return {maxOffer, ownerNet: maxOffer - owed, underwater: owed > 0 && owed >= maxOffer, buyerPrice: price, payment, expenses, cashFlow,
    capRate: price + repairs ? Math.round((rent - expenses) * 12 / (price + repairs) * 1000) / 10 : 0,
    cashOnCash: cash > 0 ? Math.round(cashFlow * 12 / cash * 1000) / 10 : 0};
}

function psDealDefaults(p) {
  const arv = p.estimate || p.data?.value || p.value || 0;
  const age = p.yearBuilt ? new Date().getFullYear() - p.yearBuilt : 30;
  return {arv, repairs: Math.round((p.sqft || 1400) * (age > 40 ? 35 : age > 20 ? 20 : 10) / 1000) * 1000, fee: 10000,
    owed: p.data?.openBalance ?? 0, rent: Math.round(arv * 0.008 / 25) * 25, taxes: Math.round(arv * 0.025 / 100) * 100, rate: 7, down: 20};
}

function psDealOpen(index) {
  const p = psResults[index], box = document.getElementById('psDeal' + index);
  if (!p || !box) return;
  if (box.innerHTML) { box.innerHTML = ''; return; }
  const d = p.deal || psDealDefaults(p);
  box.innerHTML = `<div class="greenBox" style="margin-top:8px"><b>Deal calculator</b>
    <div class="small">Starting numbers come from ${p.estimate ? 'comps' : p.data?.value ? 'BatchData' : 'the county value'}${p.data ? ' and BatchData loans' : ''}; rent, repairs and taxes are rough guesses. Change any number.</div>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:6px">${PS_DEAL_FIELDS.map(([k, label]) => `<label>${label}<input type="number" min="0" data-k="${k}" value="${d[k]}" oninput="psDealCalc(${index})"></label>`).join('')}</div>
    <p id="psDealOut${index}" class="small"></p></div>`;
  psDealCalc(index);
}

function psDealCalc(index) {
  if(!requireWorkspace())return;
  const box = document.getElementById('psDeal' + index), out = document.getElementById('psDealOut' + index);
  if (!box || !out) return;
  const d = Object.fromEntries([...box.querySelectorAll('input[data-k]')].map(i => [i.dataset.k, Number(i.value) || 0]));
  psResults[index].deal = d;
  const r = psDeal(d);
  out.innerHTML = r.maxOffer <= 0 ? '<b>No positive offer at these numbers.</b>' : `<b>Max offer to the owner: ${fmt(r.maxOffer)}</b> (70% of ARV − repairs − your fee).<br>`
    + (d.owed ? (r.underwater ? `<b>Owner owes ${fmt(d.owed)}, more than your max offer.</b> Only works as a short sale, subject-to or creative deal.<br>` : `Owner walks away with about ${fmt(r.ownerNet)} after paying off ${fmt(d.owed)}.<br>`) : '')
    + `Investor buys at ${fmt(r.buyerPrice)}. As a rental: payment ${fmt(r.payment)}/mo, other costs ${fmt(r.expenses)}/mo, cash flow <b>${r.cashFlow < 0 ? '−' : ''}${fmt(Math.abs(r.cashFlow))}/mo</b> · cap rate ${r.capRate}% · cash-on-cash ${r.cashOnCash}%. Estimates only.`;
}

function psRender(center = null) {
  document.getElementById('psResults').innerHTML = psResults.map(psCard).join('');
  document.getElementById('psBulk').classList.toggle('hidden', !psResults.length);
  return psDrawMap(center);
}

function psLoadLeaflet() {
  if (window.L) return Promise.resolve();
  if (psLeafletLoading) return psLeafletLoading;
  psLeafletLoading = new Promise((resolve, reject) => {
    const css = document.createElement('link');
    css.rel = 'stylesheet'; css.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
    css.integrity = 'sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY='; css.crossOrigin = '';
    const js = document.createElement('script');
    js.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
    js.integrity = 'sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo='; js.crossOrigin = '';
    js.onload = resolve; js.onerror = () => { psLeafletLoading = null; reject(Error('Map could not load.')); };
    document.head.append(css, js);
  });
  return psLeafletLoading;
}

// Map presentation only: keep opportunity scoring and the Recommended Approach unchanged.
function psMapStyle(p) {
  if (psIsSaved(p)) return {color: '#16a34a', reason: 'Saved lead — already in Property Leads'};
  const score = Number(p.score) || 0;
  const urgent = p.urgent === true || (p.lists || []).some(e => e.urgent === true);
  const signal = psFlags(p).find(([label]) => /absentee|equity/i.test(label))?.[0];
  if (urgent || score >= 70) return {color: '#dc2626', reason: urgent ? 'High opportunity — urgent distress reported' : 'High opportunity — score 70 or higher'};
  if (score >= 40) return {color: '#f59e0b', reason: 'Medium opportunity — score 40–69' + (signal ? ' · ' + signal : '')};
  return {color: '#2563eb', reason: 'Standard property — score below 40'};
}

function psMapPopup(p, index, reason) {
  const content = document.createElement('div');
  content.className = 'ps-dot-info';
  const address = document.createElement('strong'); address.textContent = p.address;
  const score = document.createElement('div'); score.textContent = 'Opportunity ' + (Number(p.score) || 0) + '/100';
  const why = document.createElement('p'); why.textContent = reason;
  const jump = document.createElement('button'); jump.type = 'button'; jump.textContent = 'Jump to card';
  jump.addEventListener('click', () => {
    const card = document.getElementById('psCard' + index);
    if (!card) return;
    psMap.closePopup();
    card.setAttribute('tabindex', '-1'); card.focus({preventScroll: true});
    card.scrollIntoView({behavior: 'smooth', block: 'center'});
  });
  content.append(address, score, why, jump);
  return content;
}

async function psDrawMap(center = null, keepView = false) {
  const box = document.getElementById('psMap');
  try { await psLoadLeaflet(); } catch { box.textContent = 'Map unavailable. Results are listed below.'; return; }
  if (!psMap) {
    psMap = L.map(box).setView([28.1, -81.6], 7);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {maxZoom: 19, attribution: '&copy; OpenStreetMap contributors'}).addTo(psMap);
    psMarkers = L.layerGroup().addTo(psMap);
    const locate = L.control({position: 'topright'});
    locate.onAdd = () => {
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'ps-gps-button'; button.id = 'psGpsButton';
      button.title = 'Center on my location'; button.setAttribute('aria-label', 'Center on my location');
      button.textContent = '⌖';
      L.DomEvent.disableClickPropagation(button);
      L.DomEvent.on(button, 'click', psNearMe);
      return button;
    };
    locate.addTo(psMap);
  }
  psMap.invalidateSize();
  psMarkers.clearLayers();
  const points = [];
  psResults.forEach((p, index) => {
    if (!Number.isFinite(p.lat) || !Number.isFinite(p.lng)) return;
    points.push([p.lat, p.lng]);
    const {color, reason} = psMapStyle(p);
    L.circleMarker([p.lat, p.lng], {radius: 7, color, fillColor: color, fillOpacity: .8, weight: 1})
      .bindTooltip(p.address + ' · ' + p.score + '/100')
      .bindPopup(psMapPopup(p, index, reason), {className: 'ps-property-popup', maxWidth: Math.min(280, Math.max(180, box.clientWidth - 50))})
      .addTo(psMarkers);
  });
  if (center) {
    psMap.setView(center, 18);
    if (psLocationMarker) psLocationMarker.setLatLng(center);
    else psLocationMarker = L.circleMarker(center, {radius: 9, color: '#087cca', fillColor: '#fff', fillOpacity: 1, weight: 3})
      .bindTooltip('Your location').addTo(psMap);
  } else if (!keepView && points.length) psMap.fitBounds(points, {padding: [20, 20], maxZoom: 16});
}

function psLeadFrom(p) {
  const lead = {
    a: p.address, c: p.county, city: p.city, state: p.state, parcelId: p.parcelId,
    propertyType: p.vacant ? 'Vacant Land' : p.useCode === '001' ? 'House' : '',
    owner: p.owner, mail: p.mail, equity: psEquity(p)?.pct ?? null, vault: 0,
    absentee: +(p.absentee || p.outOfState), vacant: +(p.vacant && !/vacant land/i.test(p.use||'')), tax: +(p.lists || []).some(e => /tax delinquen/i.test(e.label)), fore: +(p.lists || []).some(e => /foreclosure/i.test(e.label)),
    estimatedValue: p.value, source: p.source,
    ...(p.data ? {propertyData: p.data} : {}), ...(p.deal ? {deal:{arv:p.deal.arv,repairs:p.deal.repairs,fee:p.deal.fee}} : {}),
    notes: ['Property Search', p.use, ...psFlags(p).map(([label]) => label), p.value ? 'Assessed value ' + fmt(p.value) : ''].filter(Boolean).join(' · ')
  };
  lead.score = scoreOf(lead);
  lead.status = labelOf(lead.score);
  return lead;
}

function psIsSaved(p) {
  return leads.some(l => (l.parcelId && l.parcelId === p.parcelId && l.c === p.county) || l.a.trim().toUpperCase() === p.address.trim().toUpperCase() && (l.city || '').toUpperCase() === p.city.toUpperCase());
}

function psSaveLead(index) {
  if(!requireWorkspace())return;
  const p = psResults[index];
  const status = document.getElementById('psStatus');
  if (psIsSaved(p)) { status.textContent = 'This property is already in Property Leads.'; return; }
  const lead = psLeadFrom(p);
  if (p.nearMe) {
    const note = prompt('What did you see? (optional, e.g. tall grass, boarded windows, for-rent sign)', '');
    if (note === null) return;
    lead.notes = ['Driving for dollars ' + new Date().toISOString().slice(0, 10), note.trim().slice(0, 300), lead.notes].filter(Boolean).join(' · ');
    if (/vacant|boarded|overgrown|tall grass|abandon/i.test(note)) { lead.vacant = 1; lead.score = scoreOf(lead); lead.status = labelOf(lead.score); }
  }
  leads.unshift(lead);
  try { save(); } catch { leads.shift(); status.textContent = 'The lead could not be saved on this device.'; return; }
  render();
  psDrawMap(null, true);
  status.textContent = 'Saved ' + p.address + ' to Property Leads.';
  window.guideNotice?.('Lead saved on this device. Open My saved leads to review; check cloud sync in Settings.');
}

function psSaveAll() {
  if(!requireWorkspace())return;
  const fresh = psResults.filter(p => !psIsSaved(p)).map(psLeadFrom);
  const status = document.getElementById('psStatus');
  if (!fresh.length) { status.textContent = 'All of these properties are already saved.'; return; }
  const before = leads.length;
  leads.unshift(...fresh);
  try { save(); } catch { leads.splice(0, leads.length - before); status.textContent = 'The leads could not be saved on this device.'; return; }
  render();
  psDrawMap(null, true);
  status.textContent = 'Saved ' + fresh.length + ' properties to Property Leads.';
  window.guideNotice?.(fresh.length + ' leads saved on this device. Open My saved leads to review.');
}

function psCsvCell(value) {
  const text = String(value ?? '');
  return /[",\n]/.test(text) || /^[=+\-@]/.test(text) ? '"' + text.replace(/^([=+\-@])/, "'$1").replaceAll('"', '""') + '"' : text;
}

function psExportCsv() {
  const header = ['Opportunity score', 'Property address', 'City', 'ZIP', 'County', 'State', 'Parcel ID', 'Owner', 'Mailing address', 'Assessed value', 'Living sq ft', 'Year built', 'Use', 'Last sale', 'Last sale price', 'Signals'];
  const rows = psResults.map(p => [p.score, p.address, p.city, p.zip, p.county, p.state, p.parcelId, p.owner, p.mail, p.value, p.sqft, p.yearBuilt, p.use, p.lastSale, p.lastSalePrice, psFlags(p).map(([label]) => label).join('; ')]);
  const csv = [header, ...rows].map(row => row.map(psCsvCell).join(',')).join('\n');
  const url = URL.createObjectURL(new Blob([csv], {type: 'text/csv'}));
  const link = document.createElement('a');
  link.href = url; link.download = 'realdeals-property-list-' + todayEastern() + '.csv'; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function psMedian(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function psMiles(a, b) {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 7917.5 * Math.asin(Math.sqrt(h));
}

async function psComps(index) {
  if(!requireWorkspace())return;
  const p = psResults[index];
  const box = document.getElementById('psComps' + index);
  if (!Number.isFinite(p.lat)) { box.textContent = 'No map location is available for comps.'; return; }
  box.innerHTML = '<p class="small">Finding recent qualified sales nearby…</p>';
  try {
    const year = new Date().getFullYear();
    const where = 'CO_NO = ' + (PS_FL_COUNTIES.indexOf(p.county) + 11) + " AND PHY_CITY = '" + psQuote(p.city) + "' AND SALE_YR1 >= " + (year - 1);
    const sales = [];
    for (let page = 0, more = true; page < 3 && more; page++) {
      const data = await psFetch(psUrl('FL', {where, outFields: 'PARCEL_ID,CO_NO,PHY_ADDR1,PHY_CITY,TOT_LVG_AR,ACT_YR_BLT,SALE_PRC1,SALE_YR1,SALE_MO1,DOR_UC,QUAL_CD1',
        orderByFields: 'OBJECTID', returnGeometry: 'false', returnCentroid: 'true', resultOffset: String(page * PS_FL_PAGE), resultRecordCount: String(PS_FL_PAGE)}));
      sales.push(...data.features.filter(f => f.attributes.DOR_UC === p.useCode && f.attributes.QUAL_CD1 === '01'
        && f.attributes.SALE_PRC1 >= 10000 && f.attributes.PARCEL_ID !== p.parcelId));
      more = Boolean(data.exceededTransferLimit);
    }
    const comps = sales.map(psNormalizeFL).map(c => ({...c, miles: Number.isFinite(c.lat) ? psMiles(p, c) : null}))
      .filter(c => c.miles != null && c.miles <= 1.5).sort((a, b) => a.miles - b.miles).slice(0, 10);
    if (!comps.length) { box.innerHTML = '<p class="small">No qualified sales of this property type within 1.5 miles in the last two years.</p>'; return; }
    const median = psMedian(comps.map(c => c.lastSalePrice));
    const ppsf = psMedian(comps.filter(c => c.sqft > 0).map(c => c.lastSalePrice / c.sqft));
    const estimate = ppsf && p.sqft ? Math.round(ppsf * p.sqft) : median;
    p.estimate = estimate;
    box.innerHTML = `<div class="greenBox" style="margin-top:8px"><b>Estimated value: ${fmt(estimate)}</b>
    <div class="small">Median sale ${fmt(median)}${ppsf ? ' · ' + fmt(Math.round(ppsf)) + '/sq ft' : ''} · ${comps.length} qualified sales nearby. Estimate only — verify condition and adjust.</div>
    <ul class="small">${comps.map(c => `<li>${escapeHtml(c.address)} — ${fmt(c.lastSalePrice)} (${escapeHtml(c.lastSale)})${c.sqft ? ' · ' + c.sqft.toLocaleString() + ' sq ft' : ''}${c.miles != null ? ' · ' + c.miles.toFixed(2) + ' mi' : ''}</li>`).join('')}</ul>
    <button type="button" class="btn ghost" onclick="psUseEstimate(${index})">Use as ARV in offer calculator</button></div>`;
  } catch (error) {
    box.innerHTML = '<p class="small">' + escapeHtml(error.message) + '</p>';
  }
}

function psUseEstimate(index) {
  const field = document.getElementById('arv');
  field.value = psResults[index].estimate;
  const view = field.closest('[id^="view-"]');
  if (view) go(view.id.slice(5));
  field.scrollIntoView({behavior: 'smooth', block: 'center'});
  calcOffer();
}

function psSavedSearches() {
  try { return JSON.parse(localStorage.getItem(psSavedKey) || '[]'); } catch { return []; }
}

function psSaveSearch() {
  if(!requireWorkspace())return;
  const status = document.getElementById('psStatus');
  try {
    const c = psForm();
    psValidate(c);
    const name = prompt('Name this saved search', [c.county, c.city || c.zip, c.absentee ? 'absentee' : '', c.estate ? 'estate' : ''].filter(Boolean).join(' '));
    if (!name) return;
    const list = psSavedSearches().filter(s => s.name !== name);
    list.unshift({name: name.slice(0, 80), criteria: c, savedAt: new Date().toISOString()});
    localStorage.setItem(psSavedKey, JSON.stringify(list.slice(0, 50)));
    psRenderSaved();
    status.textContent = 'Search saved.';
  } catch (error) { status.textContent = error.message; }
}

function psRunSaved(index) {
  if(!requireWorkspace())return;
  const saved = psSavedSearches()[index];
  if (!saved) return;
  const form = document.getElementById('psForm');
  form.state.value = saved.criteria.state;
  psCounties();
  const criteria = {...saved.criteria};
  if (criteria.longTerm && !criteria.ownedYears) criteria.ownedYears = '15';
  psActiveSaved = saved.name;
  for (const [key, value] of Object.entries(criteria)) {
    const field = form.elements[key];
    if (!field || key === 'state') continue;
    if (field.type === 'checkbox') field.checked = Boolean(value); else field.value = value ?? '';
  }
  psSearch();
}

function psMarkNew(name) {
  const list = psSavedSearches();
  const saved = list.find(s => s.name === name);
  if (!saved) return '';
  const seen = Array.isArray(saved.seen) ? new Set(saved.seen) : null;
  if (seen) psResults = psResults.map(p => ({...p, isNew: !seen.has(p.id)})).sort((a, b) => b.isNew - a.isNew || b.score - a.score);
  saved.seen = [...new Set([...(saved.seen || []), ...psResults.map(p => p.id)])].slice(-3000);
  saved.lastRun = new Date().toISOString();
  localStorage.setItem(psSavedKey, JSON.stringify(list));
  psRenderSaved();
  return seen ? ' ' + psResults.filter(p => p.isNew).length + ' new since you last ran this search.' : ' Next time you run this search, new properties will be marked New.';
}

function psDeleteSaved(index) {
  const list = psSavedSearches();
  list.splice(index, 1);
  localStorage.setItem(psSavedKey, JSON.stringify(list));
  psRenderSaved();
}

function psRenderSaved() {
  const list = psSavedSearches();
  document.getElementById('psSaved').innerHTML = list.length ? list.map((s, i) =>
    `<div class="flex" style="margin:4px 0"><button type="button" onclick="psRunSaved(${i})">${escapeHtml(s.name)}${s.lastRun ? ' · last run ' + escapeHtml(new Date(s.lastRun).toLocaleDateString('en-US')) : ''}</button><button type="button" style="flex:0 0 auto" aria-label="Delete saved search ${escapeHtml(s.name)}" onclick="psDeleteSaved(${i})">✕</button></div>`).join('')
    : '<p class="small">No saved searches yet.</p>';
}

function psCounties() {
  const form = document.getElementById('psForm');
  const state = form.state.value;
  const names = PS_COUNTY_SOURCES[state] ? Object.keys(PS_COUNTY_SOURCES[state]) : state === 'FL' ? PS_FL_COUNTIES : PS_NC_COUNTIES;
  form.county.innerHTML = '<option value="">Select county</option>' + names.map(n => `<option>${n}</option>`).join('');
  form.noHomestead.closest('label').classList.toggle('hidden', state !== 'FL');
}

function propSearchShown() {
  psRenderSaved();
  return psDrawMap();
}

document.getElementById('psForm').addEventListener('submit', psSearch);
document.getElementById('psForm').state.addEventListener('change', psCounties);
psCounties();

const PS_NEAR_METERS = 60;
const psDistance = (a, b, p) => Math.hypot((p.lat - a) * 111320, (p.lng - b) * 111320 * Math.cos(a * Math.PI / 180));

// Driving for dollars: parcels at the phone's location, from the same public parcel layers as Property search.
async function psNearbyParcels(lat, lng) {
  const point = {where: '1=1', geometry: lng + ',' + lat, geometryType: 'esriGeometryPoint', inSR: '4326', spatialRel: 'esriSpatialRelIntersects',
    distance: String(PS_NEAR_METERS), units: 'esriSRUnit_Meter', resultRecordCount: '25'};
  const sources = [
    () => psFetch(psUrl('FL', {...point, outFields: PS_FL_FIELDS, returnGeometry: 'false', returnCentroid: 'true'})).then(d => d.features.map(psNormalizeFL)),
    () => psFetch(psUrl('NC', {...point, outFields: 'parno,cntyname,siteadd,scity,szip,ownname,mailadd,mcity,mstate,mzip,parval,improvval,structyear,parusedesc,saledate', returnGeometry: 'true', returnCentroid: 'true'}))
      .then(d => d.features.map(f => psNormalizeNC({...f, geometry: f.centroid || f.geometry}))),
    ...Object.entries(PS_COUNTY_SOURCES).flatMap(([state, counties]) => Object.entries(counties).map(([county, s]) => () =>
      psFetch(s.url + '?' + new URLSearchParams({f: 'json', ...point, outFields: psCountyFields(s), returnGeometry: 'true', outSR: '4326', maxAllowableOffset: '0.0001'}), 1)
        .then(d => d.features.map(f => psNormalizeCounty(state, county, s, f)))))
  ];
  const results = await Promise.allSettled(sources.map(run => run()));
  const found = results.flatMap(r => r.status === 'fulfilled' ? r.value : []).filter(p => p.parcelId);
  if (!found.length && results.every(r => r.status === 'rejected')) throw Error('The parcel services did not respond. Try again in a moment.');
  return found.map(p => ({...p, nearMe: true, meters: Number.isFinite(p.lat) ? Math.round(psDistance(lat, lng, p)) : null}))
    .sort((a, b) => (a.meters ?? 1e9) - (b.meters ?? 1e9)).slice(0, 10);
}

async function psNearMe() {
  if(!requireWorkspace())return;
  const status = document.getElementById('psStatus');
  if (psLocating) return;
  if (!navigator.geolocation) { status.textContent = 'This device cannot share its location.'; return; }
  psLocating = true;
  const gps = document.getElementById('psGpsButton');
  if (gps) { gps.disabled = true; gps.setAttribute('aria-busy', 'true'); }
  status.textContent = 'Finding your location…';
  let pos;
  try {
    pos = await new Promise((resolve, reject) => navigator.geolocation.getCurrentPosition(resolve, reject, {enableHighAccuracy: true, timeout: 20000, maximumAge: 10000}));
  } catch (error) {
    status.textContent = error?.code === 1 ? 'Location is blocked. Allow location for this site in your browser settings, then try again.' : 'Could not get your location. Try again outside or with GPS on.';
    psLocating = false;
    if (gps) { gps.disabled = false; gps.removeAttribute('aria-busy'); }
    return;
  }
  const {latitude: lat, longitude: lng} = pos.coords;
  status.textContent = 'Looking up properties next to you…';
  try {
    await psDrawMap([lat, lng]);
    const distress = psDistressIndex();
    psResults = (await psNearbyParcels(lat, lng)).map(p => ({...p, lists: psDistressLists(p, distress)})).map(p => ({...p, score: psScore(p)}));
    psActiveSaved = null;
    await psRender([lat, lng]);
    status.textContent = psResults.length
      ? 'Found ' + psResults.length + ' properties within about ' + PS_NEAR_METERS + ' m of you, closest first. Tap Save as lead to add what you see.'
      : 'No parcels found here. Automatic lookup covers all of Florida and North Carolina, and Chatham, Cobb, DeKalb, Fulton, Gwinnett, Horry and York counties.';
  } catch (error) { status.textContent = error.message; }
  finally {
    psLocating = false;
    if (gps) { gps.disabled = false; gps.removeAttribute('aria-busy'); }
  }
}

// Reuse the existing county search rather than advertising unsupported direct parcel endpoints.
const opportunityCountyPicker=document.getElementById('opportunityCounty');
opportunityCountyPicker.replaceChildren(...PS_FL_COUNTIES.slice().sort().map(c=>new Option(c,c)));opportunityCountyPicker.value='Polk';
document.getElementById('opportunityOpenSearch').addEventListener('click',()=>{const county=opportunityCountyPicker.value;if(courtOptions[opportunityType.value]){go('surplus');return;}const form=document.getElementById('psForm');if(form.querySelector('button[type=submit]').disabled){document.getElementById('opportunityOtherNote').textContent='A property search is still running. Wait for it to finish, then open your chosen county.';return;}form.reset();psResults=[];psActiveSaved=null;psRender();form.state.value='FL';psCounties();form.county.value=county;form.type.value=opportunityType.value==='vacant'?'vacant':'';go('prop-search');document.getElementById('psStatus').textContent=county+' selected. Review the filters, then press Search properties. No search was run automatically.';});
