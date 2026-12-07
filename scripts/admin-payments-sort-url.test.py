import asyncio
import re
from pathlib import Path
from urllib.parse import urlparse, parse_qs
from playwright.async_api import async_playwright
from lovable_playwright_defaults import signed_in_context

# Run after `lovable auth-session --json --self`; this check only reads the ledger.
# Screenshots stay outside the project and no payment actions are submitted.
async def main():
 Path('/tmp/browser/payment-sort').mkdir(parents=True, exist_ok=True)
 async with async_playwright() as p:
  browser = await p.chromium.launch(headless=True)
  context = await signed_in_context(browser)
  page = await context.new_page()
  errors=[]
  page.on('pageerror', lambda e: errors.append(str(e)))
  await page.goto('http://localhost:8080/admin?tab=payments', wait_until='domcontentloaded')
  due = page.get_by_role('columnheader').filter(has=page.get_by_role('button', name=re.compile(r'^(Sort by Due|Due, sorted)'))) 
  await due.wait_for(timeout=90000)
  await page.wait_for_timeout(4000)
  assert await due.get_attribute('aria-sort') == 'descending'
  assert 'sort' not in parse_qs(urlparse(page.url).query)
  count = await page.locator('tbody tr').count()
  assert count > 0
  dates = await page.locator('tbody tr td:nth-child(5)').all_text_contents()
  from datetime import datetime
  actual = [datetime.strptime(d.strip(), '%b %d, %Y') for d in dates if d.strip() and d.strip() != '—']
  assert actual == sorted(actual, reverse=True)
  print('Default Due descending; nonempty ledger rows:', count)
  await due.screenshot(path='/tmp/browser/payment-sort/default_due.png')
  amount = page.get_by_role('columnheader').filter(has=page.get_by_role('button', name=re.compile(r'^(Sort by Amount|Amount, sorted)')))
  await amount.click()
  await page.wait_for_timeout(500)
  assert parse_qs(urlparse(page.url).query).get('sort') == ['amount:asc']
  await page.reload(wait_until='domcontentloaded')
  await amount.wait_for(timeout=90000)
  assert await amount.get_attribute('aria-sort') == 'ascending'
  await amount.click()
  await page.wait_for_timeout(300)
  assert await amount.get_attribute('aria-sort') == 'descending'
  await amount.click()
  await page.wait_for_timeout(300)
  assert await due.get_attribute('aria-sort') == 'descending'
  assert 'sort' not in parse_qs(urlparse(page.url).query)
  await page.get_by_role('tab', name='Due', exact=True).click()
  await page.wait_for_timeout(500)
  assert await due.get_attribute('aria-sort') == 'ascending'
  await page.reload(wait_until='domcontentloaded')
  await due.wait_for(timeout=90000)
  assert await due.get_attribute('aria-sort') == 'ascending'
  await page.get_by_role('tab', name='Paid', exact=True).click()
  await page.wait_for_timeout(500)
  assert await page.get_by_role('columnheader').filter(has=page.get_by_role('button', name=re.compile(r'^(Sort by Paid On|Paid On, sorted)'))).get_attribute('aria-sort') == 'descending'
  await page.get_by_role('tab', name='All', exact=True).click()
  await page.wait_for_timeout(500)
  assert await due.get_attribute('aria-sort') == 'descending'
  await page.get_by_role('button', name='Filters', exact=False).click()
  await page.get_by_role('menuitem', name='Oldest First', exact=True).click()
  await page.wait_for_timeout(500)
  assert await due.get_attribute('aria-sort') == 'ascending'
  assert parse_qs(urlparse(page.url).query).get('sort') == ['due:asc']
  await page.reload(wait_until='domcontentloaded')
  await due.wait_for(timeout=90000)
  assert await due.get_attribute('aria-sort') == 'ascending'
  await page.get_by_role('button', name='Filters', exact=False).click()
  await page.get_by_role('menuitem', name='Newest First', exact=True).click()
  await page.wait_for_timeout(500)
  assert 'sort' not in parse_qs(urlparse(page.url).query)
  await page.goto('http://localhost:8080/admin?tab=payments&sort=invalid', wait_until='domcontentloaded')
  await due.wait_for(timeout=90000)
  assert await due.get_attribute('aria-sort') == 'descending'
  print('PASS: header clearing, URL persistence, menu ordering, Due/Paid quick tabs, invalid fallback; runtime errors:', len(errors))
  await browser.close()

asyncio.run(main())
