import test from 'node:test';
import assert from 'node:assert/strict';
import { createPublicAwardCollector, PUBLIC_AWARD_THEMES, PUBLIC_NEWS_THEMES } from './public-award-research.js';

test('public award collector requests every nationwide theme for a rolling 365-day window', async () => {
  const calls = [];
  const request = async (url, options) => {
    calls.push({ url, body: options.body ? JSON.parse(options.body) : null });
    return { ok: true, json: async () => String(url).includes('gdeltproject.org') ? ({ articles: [] }) : ({ results: [] }) };
  };
  const now = Date.parse('2026-12-15T12:00:00Z');
  const report = await createPublicAwardCollector({ request, newsDelayMs: 0 })({ now });
  assert.equal(calls.filter(call => call.url.includes('api.usaspending.gov')).length, PUBLIC_AWARD_THEMES.length * 4);
  assert.equal(calls.filter(call => call.url.includes('gdeltproject.org')).length, 6);\n  assert.equal(calls.filter(call => call.url.includes('api.gsa.gov/assets/gsaauctions')).length, 1);
  assert.equal(report.selectedNewsThemes, 6);
  assert.equal(report.newsSourceStatus.length, 6);
  assert.equal(PUBLIC_NEWS_THEMES.length, 24);
  assert.equal(report.schemaVersion, 3);
  assert.equal(report.requestedThemes, PUBLIC_AWARD_THEMES.length);
  assert.equal(report.successfulThemes, PUBLIC_AWARD_THEMES.length);
  assert.equal(report.period.endDate, '2026-12-15');
  assert.equal(report.period.startDate, '2025-12-15');
  assert.ok(calls.every(call => call.url.includes('api.usaspending.gov') || call.url.includes('gdeltproject.org') || call.url.includes('api.gsa.gov/assets/gsaauctions')));
  const awardCalls=calls.filter(call => call.url.includes('api.usaspending.gov'));assert.ok(awardCalls.some(call=>call.body.filters.award_type_codes.includes('A')&&call.body.fields.includes('End Date')));assert.ok(awardCalls.some(call=>call.body.filters.award_type_codes.includes('IDV_A')&&call.body.fields.includes('Last Date to Order')));assert.ok(awardCalls.some(call=>call.body.filters.award_type_codes.includes('02')&&call.body.fields.includes('Award Type')));assert.ok(awardCalls.some(call=>call.body.filters.award_type_codes.includes('07')&&call.body.fields.includes('Loan Value')));
});

test('public award collector deduplicates awards and sanitizes source data', async () => {
  const request = async (_url, options) => {
    if (String(_url).includes('gdeltproject.org')) return { ok: true, json: async () => ({ articles: [] }) };
    const keyword = JSON.parse(options.body).filters.keywords[0];
    return {
      ok: true,
      json: async () => ({
        results: [{
          'Award ID': 'AWARD-1',
          'Recipient Name': 'Example\\nRecipient',
          'Awarding Agency': 'Agency',
          'Award Amount': '1250000',
          'Total Outlays': '250000',
          Description: keyword + ' award\\u0000',
          'Base Obligation Date': '2026-11-01',
          NAICS: '237130'
        }]
      })
    };
  };
  const report = await createPublicAwardCollector({ request, newsDelayMs: 0 })({ now: Date.parse('2026-12-15T12:00:00Z') });
  assert.equal(report.awardCount, 1);
  assert.equal(report.evidence[0].id, 'market-award-1');
  assert.equal(report.evidence[0].awardAmount, 1250000);
  assert.equal(report.evidence[0].totalOutlays, 250000);
  assert.ok(!report.evidence[0].description.includes('\\u0000'));
});

test('public award collector records unavailable themes without inventing awards', async () => {
  const request = async () => { throw new Error('network down'); };
  const report = await createPublicAwardCollector({ request, newsDelayMs: 0 })({ now: Date.parse('2026-12-15T12:00:00Z') });
  assert.equal(report.awardCount, 0);
  assert.equal(report.successfulThemes, 0);
  assert.equal(report.sourceStatus.length, PUBLIC_AWARD_THEMES.length * 4);
  assert.ok(report.sourceStatus.every(x => x.status === 'unavailable' && x.errorType === 'Error' && x.errorMessage === 'network down'));
  assert.ok(report.newsSourceStatus.every(x => x.status === 'unavailable' && x.errorType === 'Error' && x.errorMessage === 'network down'));
});
