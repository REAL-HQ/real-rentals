import assert from 'node:assert/strict';
import { readFileSync,readdirSync } from 'node:fs';
import ts from 'typescript';
import { build } from 'esbuild';
const inventory=JSON.parse(readFileSync('docs/audits/ui-native-select-inventory.json','utf8'));let checks=0;
function ok(value,message){assert(value,message);checks++;console.log('PASS',message)}
for(const file of new Set(inventory.controls.map(c=>c.file))){const src=readFileSync(file,'utf8');const tree=ts.createSourceFile(file,src,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);const controls=[];function visit(n){if((ts.isJsxOpeningElement(n)||ts.isJsxSelfClosingElement(n))&&n.tagName.getText(tree)==='AppSelect')controls.push(n);ts.forEachChild(n,visit)}visit(tree);const original=inventory.controls.filter(c=>c.file===file);ok(controls.length===original.length,`${file}: all existing selects accounted for`);for(let i=0;i<original.length;i++){const current=Object.fromEntries(controls[i].attributes.properties.filter(ts.isJsxAttribute).map(a=>[a.name.text,a.initializer?.getText(tree).replace(/\s+/g,' ')??true]));for(const[key,expected]of Object.entries(original[i].props))assert.equal(current[key],expected,`${file} #${i+1}: unchanged ${key}`);ok(['aria-label','aria-labelledby','id'].some(key=>key in current),`${file} #${i+1}: field name or label association`);}}
let native=0;function walk(d){for(const e of readdirSync(d,{withFileTypes:true})){const p=d+'/'+e.name;if(e.isDirectory())walk(p);else if(p.endsWith('.tsx')){const s=readFileSync(p,'utf8');native+=(s.match(/<select\b/g)||[]).length;assert(!/\bcapitalize\b/.test(s),p+' must not blindly capitalize content')}}}walk('src/components');walk('src/routes');ok(native===1,'Only the internal native event/validation bridge remains');ok(inventory.sourceSites===120&&inventory.callsiteFiles===72,'Pinned baseline honestly contains 120 source controls / 72 callsite files');
for(const name of ['select','dropdown-menu','context-menu','menubar','popover']){const s=readFileSync(`src/components/ui/${name}.tsx`,'utf8');ok((s.includes('bg-white')||s.includes('bg-popover text-popover-foreground'))&&s.includes('z-[210]'),name+' has explicit white elevated popup surfaces');}
const output=await build({entryPoints:['src/lib/ui-display-labels.ts'],bundle:true,format:'esm',write:false});const{enumDisplayLabel}=await import('data:text/javascript;base64,'+Buffer.from(output.outputFiles[0].text).toString('base64'));for(const[v,label]of [['jv_partner','Owner'],['ach','ACH'],['past_due','Past Due'],['in_claim','In Claim'],['SUV','SUV'],['XL','XL'],['eBay Customer Name','eBay Customer Name'],['unknown_custom_value','unknown_custom_value']])ok(enumDisplayLabel(v)===label,`Explicit label/preservation: ${v}`);
ok(readFileSync('src/components/admin/AgreementBuilder.tsx','utf8').includes('length: pageOptions')&&!readFileSync('src/components/admin/AgreementBuilder.tsx','utf8').includes('innerHTML'),'PDF page options are rendered through React state, not DOM text mutation');
// KPI card subtexts stay Title Case in the strings (every word capitalized, same as displayTitleCase / Active Renter copy). Numeric and money values stay intact.
function kpiSubtextTitleCase(text){return text.split(/\s+/).filter(Boolean).every(word=>{const core=word.replace(/^[·•|/]+|[….:,!?()]+$/g,'');if(!core||/^[^A-Za-z]/.test(core))return true;return /^[A-Z]/.test(core)})}
const kpiSources={
  vehicles:readFileSync('src/components/admin/VehiclesPanel.tsx','utf8'),
  overview:readFileSync('src/components/admin/OverviewPanel.tsx','utf8'),
  payments:readFileSync('src/components/admin/PaymentSummaryCards.tsx','utf8'),
  cashflow:readFileSync('src/components/admin/PaymentsCashflowCard.tsx','utf8'),
  collections:readFileSync('src/components/admin/CollectionsPanel.tsx','utf8'),
  maintenance:readFileSync('src/components/admin/MaintenanceLog.tsx','utf8'),
  earnings:readFileSync('src/components/admin/accounting/EarningsHubHeader.tsx','utf8'),
  service:readFileSync('src/components/admin/VehicleService.tsx','utf8'),
};
for(const hint of ['Excludes Unlisted & Retired','Active Rentals','Of Active Fleet'])ok(kpiSources.vehicles.includes(`hint="${hint}"`)&&kpiSubtextTitleCase(hint),`Vehicles KPI subtext is Title Case: ${hint}`);
ok(!kpiSources.vehicles.includes('Excludes unlisted and retired')&&!kpiSources.vehicles.includes('Excludes Unlisted And Retired')&&!kpiSources.vehicles.includes('Active rentals')&&!kpiSources.vehicles.includes('Of active fleet'),'Vehicles KPI subtexts are no longer sentence case or And');
ok(kpiSources.payments.includes('"Managers & Admins"')&&!kpiSources.payments.includes('Managers And Admins')&&kpiSubtextTitleCase('Managers & Admins'),'Payments Collections KPI subtext uses &');
ok(kpiSources.vehicles.includes('label="Available"\n          value={statValue(stats?.available)}\n          tone="neutral"')&&kpiSources.vehicles.includes('label="Maintenance"\n          value={statValue(stats?.maintenance)}\n          tone="red"'),'Available and Maintenance KPI cards have no subtext');
const kpiTitleCasePins=[
  [kpiSources.overview,'Past Due','Overview Collections KPI subtext'],
  [kpiSources.overview,'$0 Outstanding','Overview Collections empty KPI subtext'],
  [kpiSources.overview,'Mileage To Review','Overview Service KPI subtext'],
  [kpiSources.overview,'Due Soon','Overview Service KPI subtext'],
  [kpiSources.overview,'0 Due','Overview Service empty KPI subtext'],
  [kpiSources.overview,'Vs Prior','Overview Revenue KPI subtext'],
  [kpiSources.overview,'No Prior Revenue To Compare','Overview Revenue empty KPI subtext'],
  [kpiSources.overview,'Renter','Overview Collections singular KPI subtext'],
  [kpiSources.overview,'Renters','Overview Collections plural KPI subtext'],
  [kpiSources.overview,'Newest First','Overview Recent Applications KPI subtext'],
  [kpiSources.payments,'No One Is Late','Payments Overdue KPI subtext'],
  [kpiSources.payments,'Nothing Due In The Next 7 Days','Payments Due This Week KPI subtext'],
  [kpiSources.payments,'Expected','Payments Collected KPI subtext'],
  [kpiSources.payments,'Renter','Payments renter-count KPI subtext'],
  [kpiSources.cashflow,'Received So Far','Payments cashflow Collected KPI subtext'],
  [kpiSources.cashflow,'Remaining Due In','Payments cashflow Upcoming KPI subtext'],
  [kpiSources.cashflow,'Past Balance','Payments cashflow Recovery KPI subtext'],
  [kpiSources.collections,'Past Balance','Collections KPI subtext'],
  [kpiSources.maintenance,'Maintenance Reminders Did Not Load','Maintenance Due KPI error subtext'],
  [kpiSources.maintenance,'0 Due','Maintenance Due empty KPI subtext'],
  [kpiSources.earnings,'} Overdue`','Earnings Upcoming Overdue KPI subtext'],
  [kpiSources.service,'No Readings Yet','Vehicle Service Mileage KPI subtext'],
  [kpiSources.service,'In Maintenance','Vehicle Service Downtime KPI subtext'],
];
for(const [src,text,label] of kpiTitleCasePins)ok(src.includes(text)&&kpiSubtextTitleCase(text.replace(/^[}`]+|[}`]+$/g,'')),`${label} is Title Case: ${text}`);
const kpiSentenceCase=[
  [kpiSources.overview,'past due'],
  [kpiSources.overview,'$0 outstanding'],
  [kpiSources.overview,'mileage to review'],
  [kpiSources.overview,'"0 due"'],
  [kpiSources.overview,' vs prior'],
  [kpiSources.overview,'no prior revenue to compare'],
  [kpiSources.overview,'renters past due'],
  [kpiSources.overview,'renter past due'],
  [kpiSources.overview,'Newest first'],
  [kpiSources.payments,'No one is late'],
  [kpiSources.payments,'Nothing due in the next 7 days'],
  [kpiSources.payments,'} expected'],
  [kpiSources.payments,' renter${'],
  [kpiSources.payments,' renters'],
  [kpiSources.maintenance,'Maintenance reminders did not load'],
  [kpiSources.maintenance,'"0 due"'],
  [kpiSources.earnings,'} overdue`'],
];
for(const [src,bad] of kpiSentenceCase)ok(!src.includes(bad),`KPI source no longer contains sentence-case subtext "${bad}"`);
ok(kpiSubtextTitleCase('3 Vehicles')&&kpiSubtextTitleCase('$1,200 Due')&&kpiSubtextTitleCase('Of $1,200 Expected (80%) · Since Dec 1')&&kpiSubtextTitleCase('2 Renters Late · Oldest 4 Days')&&kpiSubtextTitleCase('Excludes Unlisted & Retired'),'numeric and money KPI subtexts keep their values');
const overviewRevenue=kpiSources.overview.slice(kpiSources.overview.indexOf('function RevenueCard('),kpiSources.overview.indexOf('function RevenueCard(')+4500);
ok(overviewRevenue.includes('Vs Prior')&&overviewRevenue.includes('KPI_CARD_TONES.green.value')&&!overviewRevenue.includes('text-[#9A9AA3]"> Vs Prior'),'Overview Revenue Vs Prior uses the card green tone');
ok(!overviewRevenue.includes('revenue-cars')&&!overviewRevenue.includes('revenue-buckets')&&!overviewRevenue.includes('STRIPE_CHECK_BADGE')&&!overviewRevenue.includes('CarCountPill'),'Overview Revenue card omits Recorded, car-count, and rent breakdown chrome');
ok(kpiSources.overview.includes('flex items-center gap-2')&&kpiSources.overview.includes('shrink-0 items-center justify-center rounded-full')&&kpiSources.overview.includes('leading-none'),'Overview KPI count badges sit on the same centered row as the value');
ok(kpiSources.overview.includes('"Renter" : "Renters"} Past Due')&&kpiSources.overview.includes('"$0 Outstanding"'),'Overview Collections KPI subtexts stay Title Case');
console.log(checks+' UI-label inventory and contract checks passed');
