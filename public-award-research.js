// Public-sector opportunity discovery. Research evidence only; never an order signal.
export const PUBLIC_AWARD_THEMES = [
  'AI data center cloud computing',
  'semiconductor chip manufacturing',
  'electric grid transmission distribution',
  'power generation nuclear energy',
  'battery energy storage',
  'water wastewater infrastructure',
  'broadband telecommunications',
  'defense aerospace aircraft shipbuilding',
  'rail transportation highways bridges',
  'healthcare hospitals medical equipment',
  'school education construction',
  'correctional facility',
  'construction housing building materials',
  'agriculture food processing supply',
  'wildfire disaster resilience emergency response',
  'cybersecurity government information technology',
  'ports airports logistics supply chain',
  'critical minerals copper steel industrial materials',
  'police station',
  'police vehicle',
  'body camera',
  'prison',
  'jail',
  'government fleet'
];

export const PUBLIC_NEWS_THEMES = [
  '("data center" OR hyperscaler OR "AI infrastructure") sourcelang:english',
  '(semiconductor OR chipmaker OR "chip manufacturing") sourcelang:english',
  '("power grid" OR "electric transmission" OR "electricity demand") sourcelang:english',
  '(nuclear OR uranium OR "small modular reactor") sourcelang:english',
  '("battery storage" OR "energy storage" OR lithium) sourcelang:english',
  '("water infrastructure" OR wastewater OR desalination) sourcelang:english',
  '(broadband OR telecom OR "fiber optic") sourcelang:english',
  '(defense OR aerospace OR aircraft OR shipbuilding) sourcelang:english',
  '(rail OR highway OR bridge OR port OR airport) sourcelang:english',
  '(hospital OR healthcare OR "medical device" OR biotech) sourcelang:english',
  '("school construction" OR "education technology" OR "career training") sourcelang:english',
  '(prison OR correctional OR detention) sourcelang:english',
  '(housing OR construction OR cement OR "building materials") sourcelang:english',
  '(agriculture OR "food processing" OR grain OR fertilizer) sourcelang:english',
  '(wildfire OR "disaster resilience" OR "emergency response") sourcelang:english',
  '(cybersecurity OR ransomware OR "data breach") sourcelang:english',
  '(logistics OR shipping OR "supply chain" OR warehouse) sourcelang:english',
  '("copper" OR "rare earth" OR steel OR "critical minerals") sourcelang:english',
  '("police station" OR sheriff OR "law enforcement facility") sourcelang:english',
  '("police vehicle" OR patrol car OR "public safety fleet") sourcelang:english',
  '("body camera" OR dispatch OR "public safety communications" OR radio) sourcelang:english',
  '(prison OR jail OR detention OR correctional facility construction) sourcelang:english',
  '(courthouse OR municipal building OR government facility construction) sourcelang:english',
  '(government fleet OR surplus equipment OR heavy equipment auction) sourcelang:english'
];

const API = 'https://api.usaspending.gov/api/v2/search/spending_by_award/';
const GDELT_API = 'https://api.gdeltproject.org/api/v2/doc/doc';
const SAM_API = 'https://api.sam.gov/opportunities/v2/search';
const SOURCE = 'https://www.usaspending.gov/';
const COMMON_FIELDS = [
  'Award ID', 'Recipient Name', 'Awarding Agency', 'Awarding Sub Agency',
  'Description', 'Base Obligation Date', 'Last Modified Date',
  'Place of Performance State Code', 'Place of Performance Zip5', 'Recipient UEI'
];
const AWARD_FAMILIES = [
  {
    name: 'contracts',
    codes: ['A','B','C','D'],
    sort: 'Award Amount',
    fields: [...COMMON_FIELDS,'Award Amount','Total Outlays','Start Date','End Date','NAICS','PSC','Award Type']
  },
  {
    name: 'idvs',
    codes: ['IDV_A','IDV_B','IDV_B_A','IDV_B_B','IDV_B_C','IDV_C','IDV_D','IDV_E'],
    sort: 'Award Amount',
    fields: [...COMMON_FIELDS,'Award Amount','Total Outlays','Start Date','End Date','Last Date to Order','NAICS','PSC','Award Type']
  }
];
const clean = (value, max = 260) => typeof value === 'string'
  ? value.replace(/[\u0000-\u001f]/g, ' ').replace(/\\u000[0-9a-f]/gi, ' ').replace(/\s+/g, ' ').trim().slice(0, max)
  : null;
const safeArticleUrl = value => { try { const u = new URL(value); return u.protocol === 'https:' && !u.username && !u.password ? u.href : null; } catch { return null; } };
const gdeltDate = value => { const m = typeof value === 'string' && value.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/); return m ? new Date(Date.UTC(+m[1],+m[2]-1,+m[3],+m[4],+m[5],+m[6])).toISOString() : null; };
const amount = value => {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
};

export function createPublicAwardCollector({ request = fetch, newsDelayMs = 1200, env = process.env } = {}) {
  return async function collectPublicAwards({ now = Date.now() } = {}) {
    const endDate = new Date(now).toISOString().slice(0, 10);
    const startDate = new Date(now - 365 * 86400000).toISOString().slice(0, 10);
    const results = [];
    const sourceStatus = [];
    const awardSlot = Math.floor(now / (3 * 60 * 60 * 1000));
    const targetedNames = ['correctional facility','police station','police vehicle','body camera','prison','jail','government fleet'];
    const targetedAwardThemes = PUBLIC_AWARD_THEMES.filter(theme => targetedNames.includes(theme));
    const generalAwardThemes = PUBLIC_AWARD_THEMES.filter(theme => !targetedNames.includes(theme));
    const rotatingStart = generalAwardThemes.length ? (awardSlot * 5) % generalAwardThemes.length : 0;
    const rotatingAwardThemes = Array.from({ length: Math.min(5, generalAwardThemes.length) }, (_, i) => generalAwardThemes[(rotatingStart + i) % generalAwardThemes.length]);
    const selectedAwardThemes = [...targetedAwardThemes, ...rotatingAwardThemes];
    for (let i = 0; i < selectedAwardThemes.length; i += 2) {
      const batch = selectedAwardThemes.slice(i, i + 2);
      const batchResults = await Promise.all(batch.flatMap(theme => AWARD_FAMILIES.map(async family => {
        try {
          const response = await request(API, {
            method: 'POST',
            headers: { 'Accept': 'application/json', 'Content-Type': 'application/json', 'User-Agent': 'AI-Stock-Income-Tracker/2.0 public-sector research', 'Referer': 'https://www.usaspending.gov/' },
            body: JSON.stringify({
              filters: {
                keywords: [theme],
                time_period: [{ start_date: startDate, end_date: endDate }],
                award_type_codes: family.codes
              },
              fields: family.fields,
              limit: 1,
              page: 1,
              sort: family.sort,
              order: 'desc',
              subawards: false
            }),
            redirect: 'error',
            signal: AbortSignal.timeout(7000)
          });
          if (!response.ok) throw new Error('HTTP ' + response.status);
          const payload = await response.json();
          const rows = Array.isArray(payload?.results) ? payload.results : [];
          return {
            theme,
            family: family.name,
            status: 'available',
            httpStatus: response.status,
            rows: rows.map(row => ({
              theme,
              awardFamily: family.name,
              awardId: clean(row['Award ID'], 100),
              recipient: clean(row['Recipient Name'], 140),
              agency: clean(row['Awarding Agency'], 120),
              subAgency: clean(row['Awarding Sub Agency'], 120),
              awardAmount: amount(row['Award Amount'] ?? row['Loan Value']),
              totalOutlays: amount(row['Total Outlays']),
              subsidyCost: amount(row['Subsidy Cost']),
              description: clean(row.Description, 300),
              obligationDate: clean(row['Base Obligation Date'] || row['Issued Date'], 30),
              startDate: clean(row['Start Date'], 30),
              endDate: clean(row['End Date'], 30),
              modifiedDate: clean(row['Last Modified Date'], 30),
              naics: clean(row.NAICS, 80),
              psc: clean(row.PSC, 80),
              performanceStateCode: clean(String(row['Place of Performance State Code'] ?? ''), 8),
              performanceZip: clean(String(row['Place of Performance Zip5'] ?? ''), 10),
              recipientUei: clean(row['Recipient UEI'], 24),
              awardType: clean(row['Award Type'], 80),
              cfdaNumber: clean(row['CFDA Number'], 40)
            })).filter(row => row.awardId || row.recipient || row.description)
          };
        } catch (error) {
          return { theme, family: family.name, status: 'unavailable', errorType: clean(error?.name, 60) || 'UnknownError', errorMessage: clean(error?.message, 180) || 'No error details returned', rows: [] };
        }
      })));
      results.push(...batchResults);
    }

    const seen = new Set();
    const evidence = [];
    for (const group of results) {
      sourceStatus.push({ theme: group.theme, family: group.family, status: group.status, returned: group.rows.length, ...(group.httpStatus ? { httpStatus: group.httpStatus } : {}), ...(group.errorType ? { errorType: group.errorType } : {}), ...(group.errorMessage ? { errorMessage: group.errorMessage } : {}) });
      for (const row of group.rows) {
        const key = row.awardId || [row.recipient, row.description, row.obligationDate].join('|');
        if (!key || seen.has(key)) continue;
        seen.add(key);
        evidence.push({
          id: 'market-award-' + (evidence.length + 1),
          type: 'government_award_signal',
          source: 'USAspending.gov federal contract and grant award data',
          url: SOURCE,
          asOf: row.modifiedDate || row.obligationDate || endDate,
          ...row
        });
        if (evidence.length >= 48) break;
      }
      if (evidence.length >= 48) break;
    }
    const awardEvidence = evidence.slice();
    const newsEvidence = [];
    const newsSourceStatus = [];
    const newsBatchSize = 6;
    const newsBatchCount = Math.ceil(PUBLIC_NEWS_THEMES.length / newsBatchSize);
    const newsSlot = Math.floor(now / (3 * 60 * 60 * 1000));
    const newsStart = (newsSlot % newsBatchCount) * newsBatchSize;
    const selectedNewsThemes = PUBLIC_NEWS_THEMES.slice(newsStart, newsStart + newsBatchSize);
    const seenArticles = new Set();
    const newsResults = [];
    for (let offset = 0; offset < selectedNewsThemes.length; offset += 2) {
      const newsBatch = selectedNewsThemes.slice(offset, offset + 2);
      newsResults.push(...await Promise.all(newsBatch.map(async theme => {
      try {
        const url = new URL(GDELT_API);
        url.searchParams.set('query', theme);
        url.searchParams.set('mode', 'ArtList');
        url.searchParams.set('format', 'json');
        url.searchParams.set('timespan', '7d');
        url.searchParams.set('maxrecords', '3');
        url.searchParams.set('sort', 'DateDesc');
        const response = await request(url.href, { headers: { 'Accept': 'application/json', 'User-Agent': 'AI-Stock-Income-Tracker/2.0 public-sector research' }, redirect: 'error', signal: AbortSignal.timeout(6000) });
        if (!response.ok) throw new Error('HTTP ' + response.status);
        const payload = await response.json();
        const articles = Array.isArray(payload?.articles) ? payload.articles : [];
        const items = [];
        for (const article of articles) {
          const articleUrl = safeArticleUrl(article.url);
          const asOf = gdeltDate(article.seendate);
          if (!articleUrl || !asOf || Date.parse(asOf) > now || now - Date.parse(asOf) > 7 * 86400000 || typeof article.title !== 'string') continue;
          items.push({ articleUrl, asOf, headline: clean(article.title, 220), publisher: clean(article.domain, 100), sourceCountry: clean(article.sourcecountry, 60), language: clean(article.language, 24) });
          if (items.length >= 2) break;
        }
        return { theme, status: 'available', httpStatus: response.status, items };
      } catch (error) {
        return { theme, status: 'unavailable', errorType: clean(error?.name, 60) || 'UnknownError', errorMessage: clean(error?.message, 180) || 'No error details returned', items: [] };
      }
      })));
      if (offset + 2 < selectedNewsThemes.length && newsDelayMs > 0) await new Promise(resolve => setTimeout(resolve, newsDelayMs));
    }
    for (const group of newsResults) {
      let returned = 0;
      for (const item of group.items) {
        if (seenArticles.has(item.articleUrl) || newsEvidence.length >= 24) continue;
        seenArticles.add(item.articleUrl);
        newsEvidence.push({ id: 'market-news-' + (newsEvidence.length + 1), type: 'market_news_article', source: 'GDELT DOC 2.0 global news index', url: item.articleUrl, asOf: item.asOf, theme: group.theme, headline: item.headline, publisher: item.publisher, sourceCountry: item.sourceCountry, language: item.language });
        returned++;
      }
      newsSourceStatus.push({ theme: group.theme, status: group.status, returned, ...(group.httpStatus ? { httpStatus: group.httpStatus } : {}), ...(group.errorType ? { errorType: group.errorType } : {}), ...(group.errorMessage ? { errorMessage: group.errorMessage } : {}) });
    }
    // SAM.gov adds current solicitations, award notices and surplus-property sale notices.
    const samSourceStatus = { status: 'unavailable', returned: 0, reason: 'missing_api_key' };
    const samEvidence = [];
    if (env.SAM_GOV_API_KEY) {
      const samThemes = [
        'prison jail correctional facility detention',
        'police station sheriff law enforcement facility',
        'police vehicle patrol car public safety fleet',
        'body camera dispatch public safety communications',
        'government surplus equipment heavy equipment vehicle',
        'correctional facility renovation detention construction'
      ];
      const samGroups = await Promise.all(samThemes.map(async theme => {
        try {
          const u = new URL(SAM_API);
          u.searchParams.set('api_key', env.SAM_GOV_API_KEY);
          u.searchParams.set('postedFrom', new Date(now - 365 * 86400000).toISOString().slice(5, 7) + '/' + new Date(now - 365 * 86400000).toISOString().slice(8, 10) + '/' + new Date(now - 365 * 86400000).toISOString().slice(0, 4));
          u.searchParams.set('postedTo', new Date(now).toISOString().slice(5, 7) + '/' + new Date(now).toISOString().slice(8, 10) + '/' + new Date(now).toISOString().slice(0, 4));
          for (const ptype of ['o','a','g']) u.searchParams.append('ptype', ptype);
          u.searchParams.set('title', theme);
          u.searchParams.set('limit', '10');
          u.searchParams.set('offset', '0');
          const response = await request(u.href, { headers: { 'Accept': 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(5000) });
          if (!response.ok) throw new Error('HTTP ' + response.status);
          const payload = await response.json();
          const rows = Array.isArray(payload?.opportunitiesData) ? payload.opportunitiesData : [];
          return { theme, status: 'available', totalRecords: Number.isFinite(Number(payload?.totalRecords)) ? Number(payload.totalRecords) : rows.length, rows };
        } catch (error) {
          return { theme, status: 'unavailable', errorType: clean(error?.name, 60) || 'UnknownError', errorMessage: clean(error?.message, 180) || 'No error details returned', rows: [] };
        }
      }));
      const seenSam = new Set();
      for (const group of samGroups) {
        for (const row of group.rows) {
          const noticeId = clean(row?.noticeId, 100);
          if (!noticeId || seenSam.has(noticeId)) continue;
          seenSam.add(noticeId);
          const award = row?.award && typeof row.award === 'object' ? row.award : {};
          const awardee = award.awardee && typeof award.awardee === 'object' ? award.awardee : {};
          const perf = row?.placeOfPerformance && typeof row.placeOfPerformance === 'object' ? row.placeOfPerformance : {};
          const state = perf.state && typeof perf.state === 'object' ? perf.state : {};
          const procurementType = clean(row?.type || row?.baseType, 100);
          const isSale = /sale of surplus property/i.test(procurementType || '') || /surplus property|government auction/i.test(row?.title || '');
          samEvidence.push({
            id: 'market-sam-' + (samEvidence.length + 1),
            type: isSale ? 'government_auction_signal' : 'sam_project_signal',
            source: 'SAM.gov Contract Opportunities Public API',
            url: safeArticleUrl(row?.uiLink) || 'https://sam.gov/content/opportunities',
            asOf: clean(row?.postedDate, 30) || endDate,
            noticeId,
            headline: clean(row?.title, 220),
            theme: group.theme,
            agency: clean(row?.fullParentPathName || [row?.department, row?.subTier, row?.office].filter(Boolean).join(' / '), 160),
            recipient: clean(awardee?.name, 140),
            awardId: clean(award?.number, 100),
            awardAmount: amount(award?.amount),
            awardDate: clean(award?.date, 30),
            procurementType,
            responseDeadline: clean(row?.responseDeadLine || row?.reponseDeadLine, 30),
            naics: clean(row?.naicsCode, 40),
            classificationCode: clean(row?.classificationCode, 40),
            performanceStateCode: clean(state?.code, 8),
            sourceCountry: 'USA'
          });
          if (samEvidence.length >= 36) break;
        }
        if (samEvidence.length >= 36) break;
      }
      samSourceStatus.status = samGroups.every(x => x.status === 'available') ? 'available' : 'partial';
      samSourceStatus.returned = samEvidence.length;
      samSourceStatus.queries = samGroups.map(x => ({ theme: x.theme, status: x.status, returned: x.rows.length, ...(x.errorType ? { errorType: x.errorType } : {}), ...(x.errorMessage ? { errorMessage: x.errorMessage } : {}) }));
    }

    // GSA surplus auctions are a separate equipment-market signal, not a contract award.
    let auctionSourceStatus = { status: 'unavailable', returned: 0, reason: 'missing_api_key' };
    const auctionEvidence = [];
    if (env.GSA_AUCTIONS_API_KEY) {
      try {
        const auctionUrl = new URL('https://api.gsa.gov/assets/gsaauctions/v2/auctions');
        auctionUrl.searchParams.set('api_key', env.GSA_AUCTIONS_API_KEY);
        auctionUrl.searchParams.set('format', 'JSON');
        const auctionResponse = await request(auctionUrl.href, { redirect: 'error', signal: AbortSignal.timeout(10000) });
        if (!auctionResponse.ok) throw new Error('HTTP ' + auctionResponse.status);
        const auctionPayload = await auctionResponse.json();
        const auctionRows = Array.isArray(auctionPayload) ? auctionPayload
          : Array.isArray(auctionPayload?.Auctions) ? auctionPayload.Auctions
          : Array.isArray(auctionPayload?.auctions) ? auctionPayload.auctions
          : Array.isArray(auctionPayload?.results) ? auctionPayload.results
          : Array.isArray(auctionPayload?.data) ? auctionPayload.data : [];
        const seenLots = new Set();
        for (const lot of auctionRows) {
          const saleNo = clean(lot?.SaleNo, 30), lotNo = clean(String(lot?.LotNo ?? ''), 12);
          const itemName = clean(lot?.ItemName, 120), description = clean(lot?.LotDescript || (Array.isArray(lot?.LotInfo) ? lot.LotInfo.map(info => info?.LotDescript).filter(Boolean).join(' ') : ''), 160);
          const key = saleNo && lotNo ? saleNo + '-' + lotNo : itemName + '|' + description;
          if (!key || seenLots.has(key) || (!itemName && !description)) continue;
          const context = [itemName, description, lot?.AgencyName, lot?.BureauName].filter(Boolean).join(' ');
          if (!/vehicle|fleet|truck|bus|tractor|construction|heavy equipment|machinery|generator|computer|server|network|radio|camera|medical|laboratory|aircraft|vessel|ship|water|pump|transformer|battery|solar|industrial|office equipment/i.test(context)) continue;
          seenLots.add(key);
          const detailUrl = safeArticleUrl(lot?.ItemDescURL);
          auctionEvidence.push({
            id: 'market-auction-' + (auctionEvidence.length + 1),
            type: 'government_auction_signal',
            source: 'GSA Auctions public listings API',
            url: detailUrl || 'https://www.gsaauctions.gov/',
            asOf: clean(lot?.AucStartDt, 20) || endDate,
            startDate: clean(lot?.AucStartDt, 20), endDate: clean(lot?.AucEndDt, 20),
            biddersCount: Number.isFinite(Number(lot?.BiddersCount)) ? Number(lot.BiddersCount) : null,
            saleNo, lotNo, itemName, description,
            agency: clean(lot?.AgencyName || lot?.BureauName, 100),
            status: clean(lot?.AuctionStatus, 8),
            state: clean(lot?.PropertyState || lot?.LocationST, 8),
            reserve: amount(lot?.Reserve),
            highBid: amount(lot?.HighBidAmount)
          });
          if (auctionEvidence.length >= 24) break;
        }
        auctionSourceStatus = { status: 'available', returned: auctionEvidence.length };
      } catch (error) {
        auctionSourceStatus = { status: 'unavailable', returned: 0, errorType: clean(error?.name, 60) || 'UnknownError', errorMessage: clean(error?.message, 180) || 'No error details returned' };
      }
    }

    return {
      schemaVersion: 9,
      source: 'USAspending.gov',
      newsSource: 'GDELT DOC 2.0',
      auctionSource: 'GSA Auctions public listings API',
      auctionSourceStatus,
      samSourceStatus,
      sourceStatus,
      newsSourceStatus,
      selectedNewsThemes: selectedNewsThemes.length,
      evidence: [...awardEvidence, ...newsEvidence, ...samEvidence, ...auctionEvidence],
      requestedThemes: PUBLIC_AWARD_THEMES.length,
      successfulThemes: new Set(sourceStatus.filter(x => x.status === 'available').map(x => x.theme)).size,
      requestedQueries: selectedAwardThemes.length * AWARD_FAMILIES.length,
      themeRotation: { totalThemes: PUBLIC_AWARD_THEMES.length, scannedThemes: selectedAwardThemes.length, targetedThemes: targetedAwardThemes.length, rotationHours: 3, estimatedFullCoverageHours: Math.ceil(generalAwardThemes.length / 5) * 3 },
      successfulQueries: sourceStatus.filter(x => x.status === 'available').length,
      awardCount: awardEvidence.length,
      newsCount: newsEvidence.length,
      auctionCount: auctionEvidence.length,
      samOpportunityCount: samEvidence.length,
      period: { startDate, endDate },
      newsPeriod: '7d',
      newsSlot
    };
  };
}
