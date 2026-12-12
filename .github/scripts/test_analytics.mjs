import assert from 'node:assert/strict';
import fs from 'node:fs';
import {validatePrelaunchConfig,activatePrelaunch} from '../../docs/prelaunch-config.mjs';

const config = {schema:'prelaunch-config/v1', analytics:{provider:'plausible',status:'off',domain:'tradercockpit.app',scriptSrc:''}};
assert.equal(validatePrelaunchConfig(config).analytics.status, 'off', 'Analytics configuration must work without an email-capture service');
for (const scriptSrc of ['http://plausible.io/js/script.js','https://plausible.io.evil.example/script.js','https://evil.example/script.js']) {
  assert.throws(() => validatePrelaunchConfig({...config,analytics:{...config.analytics,status:'active',scriptSrc}}), /HTTPS snippet/);
}
assert.equal(validatePrelaunchConfig({...config,analytics:{...config.analytics,status:'active',scriptSrc:'https://plausible.io/js/script.tagged-events.js'}}).analytics.domain, 'tradercockpit.app');

const ga4Config = {
  schema:'prelaunch-config/v1',
  analytics:{
    provider:'ga4',
    status:'active',
    domain:'trader-cockpit.com',
    measurementId:'G-2799Q3EEH3',
    scriptSrc:'https://www.googletagmanager.com/gtag/js?id=G-2799Q3EEH3',
  },
};
assert.equal(validatePrelaunchConfig(ga4Config).analytics.measurementId, 'G-2799Q3EEH3');
for (const badSrc of [
  'http://www.googletagmanager.com/gtag/js?id=G-2799Q3EEH3',
  'https://www.googletagmanager.com/gtag/js?id=G-OTHER12345',
  'https://evil.example/gtag/js?id=G-2799Q3EEH3',
]) {
  assert.throws(() => validatePrelaunchConfig({...ga4Config,analytics:{...ga4Config.analytics,scriptSrc:badSrc}}), /HTTPS snippet/);
}
assert.throws(() => validatePrelaunchConfig({...ga4Config,analytics:{...ga4Config.analytics,measurementId:'BAD'}}), /measurementId/);

// Verify the committed production config parses cleanly.
const liveConfig = JSON.parse(fs.readFileSync(new URL('../../docs/prelaunch-config.v1.json', import.meta.url), 'utf8'));
assert.equal(validatePrelaunchConfig(liveConfig).analytics.provider, 'ga4');
console.log('ANALYTICS: PASS (independent configuration; HTTPS provider boundary)');

// Exercise both Plausible and GA4 loaders against the DOM boundary.
let appended = [];
globalThis.document={documentElement:{dataset:{}},addEventListener(){},createElement(){return {dataset:{}}},head:{appendChild(script){
  appended.push(script);
}}};
globalThis.window={addEventListener(){}};

activatePrelaunch(validatePrelaunchConfig({...config,analytics:{...config.analytics,status:'active',scriptSrc:'https://plausible.io/js/pa-test.js'}}));
assert.equal(typeof globalThis.plausible.init,'function','initialize the current Plausible snippet before loading it');
assert.deepEqual(globalThis.plausible.o,{},'supply the provider defaults before its script executes');
assert.equal(appended[0].src,'https://plausible.io/js/pa-test.js');

activatePrelaunch(validatePrelaunchConfig(ga4Config));
assert.ok(Array.isArray(globalThis.dataLayer) && globalThis.dataLayer.length >= 2, 'initialize GA4 dataLayer before script execution');
assert.equal(typeof globalThis.gtag, 'function', 'define gtag before loading the GA4 script');
assert.equal(appended[1].src, 'https://www.googletagmanager.com/gtag/js?id=G-2799Q3EEH3');
assert.equal(appended[1].async, true);
console.log('ANALYTICS: PASS (Plausible and GA4 provider initialization precedes script execution)');
