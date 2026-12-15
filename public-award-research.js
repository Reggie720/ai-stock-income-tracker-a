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
  'correctional facilities detention operations',
  'construction housing building materials',
  'agriculture food processing supply',
  'wildfire disaster resilience emergency response',
  'cybersecurity government information technology',
  'ports airports logistics supply chain',
  'critical minerals copper steel industrial materials'
];

const API = 'https://api.usaspending.gov/api/v2/search/spending_by_award/';
const SOURCE = 'https://www.usaspending.gov/';
const FIELDS = [
  'Award ID', 'Recipient Name', 'Awarding Agency', 'Awarding Sub Agency',
  'Award Amount', 'Total Outlays', 'Description', 'Base Obligation Date',
  'Start Date', 'End Date', 'Last Modified Date', 'NAICS', 'PSC',
  'Place of Performance State Code', 'Place of Performance Zip5', 'Recipient UEI'
];
const clean = (value, max = 260) => typeof value === 'string'
  ? value.replace(/[\\u0000-\\u001f]/g, ' ').replace(/\\s+/g, ' ').trim().slice(0, max)
  : null;
const amount = value => {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
};

export function createPublicAwardCollector({ request = fetch } = {}) {
  return async function collectPublicAwards({ now = Date.now() } = {}) {
    const endDate = new Date(now).toISOString().slice(0, 10);
    const startDate = new Date(now - 365 * 86400000).toISOString().slice(0, 10);
    const results = [];
    const sourceStatus = [];
    for (let i = 0; i < PUBLIC_AWARD_THEMES.length; i += 6) {
      const batch = PUBLIC_AWARD_THEMES.slice(i, i + 6);
      const batchResults = await Promise.all(batch.map(async theme => {
        try {
          const response = await request(API, {
            method: 'POST',
            headers: { 'Accept': 'application/json', 'Content-Type': 'application/json' },
            body: JSON.stringify({
              filters: {
                keywords: [theme],
                time_period: [{ start_date: startDate, end_date: endDate }],
                award_type_codes: ['A', 'B', 'C', 'D', '02', '03', '04', '05']
              },
              fields: FIELDS,
              limit: 4,
              page: 1,
              sort: 'Award Amount',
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
            status: 'available',
            rows: rows.map(row => ({
              theme,
              awardId: clean(row['Award ID'], 100),
              recipient: clean(row['Recipient Name'], 140),
              agency: clean(row['Awarding Agency'], 120),
              subAgency: clean(row['Awarding Sub Agency'], 120),
              awardAmount: amount(row['Award Amount']),
              totalOutlays: amount(row['Total Outlays']),
              description: clean(row.Description, 300),
              obligationDate: clean(row['Base Obligation Date'], 30),
              startDate: clean(row['Start Date'], 30),
              endDate: clean(row['End Date'], 30),
              modifiedDate: clean(row['Last Modified Date'], 30),
              naics: clean(row.NAICS, 80),
              psc: clean(row.PSC, 80),
              performanceStateCode: clean(String(row['Place of Performance State Code'] ?? ''), 8),
              performanceZip: clean(String(row['Place of Performance Zip5'] ?? ''), 10),
              recipientUei: clean(row['Recipient UEI'], 24)
            })).filter(row => row.awardId || row.recipient || row.description)
          };
        } catch {
          return { theme, status: 'unavailable', rows: [] };
        }
      }));
      results.push(...batchResults);
    }

    const seen = new Set();
    const evidence = [];
    for (const group of results) {
      sourceStatus.push({ theme: group.theme, status: group.status, returned: group.rows.length });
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
        if (evidence.length >= 36) break;
      }
      if (evidence.length >= 36) break;
    }
    return {
      source: 'USAspending.gov',
      sourceStatus,
      evidence,
      requestedThemes: PUBLIC_AWARD_THEMES.length,
      successfulThemes: sourceStatus.filter(x => x.status === 'available').length,
      awardCount: evidence.length,
      period: { startDate, endDate }
    };
  };
}
