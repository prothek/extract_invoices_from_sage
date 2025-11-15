import dotenv from 'dotenv';
import puppeteer from 'puppeteer-extra';
import StealthPlugin from 'puppeteer-extra-plugin-stealth';

dotenv.config();
puppeteer.use(StealthPlugin());

const BASE_URL = 'https://accounting.sageone.co.za';

function delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

async function login(page) {
    const email = process.env.SAGE_EMAIL;
    const password = process.env.SAGE_PASSWORD;

    if (!email || !password) {
        throw new Error('SAGE_EMAIL and SAGE_PASSWORD must be set in .env');
    }

    console.error('Navigating to login page...');
    await page.goto(BASE_URL, { waitUntil: 'networkidle2' });

    const emailSelector =
        'input[type="email"], input[name="email"], input[id*="Email"], input[id*="email"], input[name="Username"], input[id*="UserName"], input[id*="username"]';
    const passwordSelector = 'input[type="password"]';

    await page.waitForSelector(emailSelector, { timeout: 60000 });
    await page.click(emailSelector);
    await page.type(emailSelector, email, { delay: 50 });

    await page.waitForSelector(passwordSelector, { timeout: 60000 });
    await page.click(passwordSelector);
    await page.type(passwordSelector, password, { delay: 50 });

    console.error('Submitting login form...');
    await Promise.allSettled([
        page.keyboard.press('Enter'),
        page.waitForNavigation({ waitUntil: 'networkidle2', timeout: 60000 })
    ]);

    await delay(5000);
    console.error('Logged in (or at least past login page).');
}

async function goToCustomerTaxInvoices(page) {
    console.error('Navigating to Customer Tax Invoices via DOM click...');

    await page.waitForSelector('nav #nav, #nav', { timeout: 60000 }).catch(() => {});

    const clicked = await page.evaluate(() => {
        const selector = 'a[href="/app#/taxInvoiceMaintenance"]';
        const link = document.querySelector(selector);
        if (!link) return false;
        link.click();
        return true;
    });

    if (!clicked) {
        throw new Error('Could not find Customer Tax Invoices menu link (a[href="/app#/taxInvoiceMaintenance"]).');
    }

    await delay(5000);

    await page.waitForSelector('table.table-listing.maintenance-grid tbody tr', {
        timeout: 60000
    });
    console.error('Customer Tax Invoices grid loaded.');
}

async function getPaginationInfo(page) {
    return page.evaluate(() => {
        const labelEl = document.querySelector('.sage-paging label');
        if (!labelEl) {
            return { totalPages: 1, pageLimit: 0, totalItems: 0 };
        }
        const text = labelEl.textContent || '';
        const m = text.match(/Display\s+(\d+)\s*-\s*(\d+)\s*of\s*(\d+)/i);
        if (!m) {
            return { totalPages: 1, pageLimit: 0, totalItems: 0 };
        }
        const start = parseInt(m[1], 10);
        const end = parseInt(m[2], 10);
        const total = parseInt(m[3], 10);
        const pageLimit = end - start + 1;
        const totalPages = pageLimit ? Math.ceil(total / pageLimit) : 1;
        return { totalPages, pageLimit, totalItems: total };
    });
}

async function goToPage(page, pageNumber) {
    console.error(`Switching to page ${pageNumber}...`);

    const clicked = await page.evaluate(pageNum => {
        const pager = document.querySelector('.sage-paging .pagination');
        if (!pager) return false;
        const links = Array.from(pager.querySelectorAll('a'));
        const link = links.find(a => (a.textContent || '').trim() === String(pageNum));
        if (!link) return false;
        link.click();
        return true;
    }, pageNumber);

    if (!clicked) {
        console.error(`Page link ${pageNumber} not found in paginator.`);
        return false;
    }

    await delay(4000);

    await page.waitForSelector('table.table-listing.maintenance-grid tbody tr', {
        timeout: 30000
    });

    return true;
}

async function extractInvoiceTable(page) {
    console.error('Extracting invoice listing rows for current page...');

    return page.evaluate(() => {
        const rows = Array.from(
            document.querySelectorAll('table.table-listing.maintenance-grid tbody tr')
        );
        const norm = v => (v || '').replace(/\u00a0/g, ' ').trim();
        const result = [];

        for (const row of rows) {
            const get = sel => {
                const el = row.querySelector(sel);
                return norm(el ? el.textContent : '');
            };

            const customerName = get('td[ng-hide*="Customer.Name"] span');

            const documentCell = row.querySelector('td[ng-hide*="DocumentNumber"]');
            let documentNumber = '';
            let documentLink = null;
            if (documentCell) {
                const numEl = documentCell.querySelector('b, span');
                documentNumber = norm(numEl ? numEl.textContent : '');
                const linkEl = documentCell.querySelector('a');
                if (linkEl) {
                    documentLink = linkEl.getAttribute('href');
                }
            }

            const reference = get('td[ng-hide*="Reference"] span');
            const taxReference = get('td[ng-hide*="TaxReference"] span');
            const date = get('td[ng-hide*="Date"] span');
            const dueDate = get('td[ng-hide*="DueDate"] span');
            const exclusive = get('td[ng-hide*="Exclusive"] span');
            const tax = get('td[ng-hide*="Tax"] span');
            const total = get('td[ng-hide*="Total"] span');
            const amountDue = get('td[ng-hide*="AmountDue"] span');
            const status = get('td[ng-hide*="Status"] span');

            if (!customerName && !documentNumber) continue;

            result.push({
                customerName,
                documentNumber,
                documentLink,
                reference,
                taxReference,
                date,
                dueDate,
                exclusive,
                tax,
                total,
                amountDue,
                status
            });
        }

        return result;
    });
}

async function extractInvoiceLinesFromLink(page, href) {
    if (!href) return [];

    const url = href.startsWith('http') ? href : new URL(href, BASE_URL).toString();
    console.error(`Opening invoice detail page: ${url}`);

    const browser = await page.browser();
    const cookies = await page.cookies();
    const detailPage = await browser.newPage();
    detailPage.setDefaultNavigationTimeout(60000);

    if (cookies.length) {
        await detailPage.setCookie(...cookies);
    }

    await detailPage.goto(url, { waitUntil: 'networkidle2' }).catch(() => {});
    await detailPage
        .waitForSelector('.x-grid3-body .x-grid3-row-table', { timeout: 20000 })
        .catch(() => {});

    const lines = await detailPage.evaluate(() => {
        const bodies = Array.from(
            document.querySelectorAll('.x-grid3-body .x-grid3-row-table > tbody')
        );
        const norm = v => (v || '').replace(/\u00a0/g, ' ').trim();

        return bodies
            .map(tb => {
                const row = tb.querySelector('tr:not(.x-grid3-row-body-tr)');
                if (!row) return null;

                const cellText = cls => {
                    const inner = row.querySelector(`td.${cls} .x-grid3-cell-inner`);
                    return norm(inner ? inner.textContent : '');
                };

                return {
                    documentLineId: cellText('x-grid3-td-1'),
                    type: cellText('x-grid3-td-2'),
                    selection: cellText('x-grid3-td-ItemColumn'),
                    description: cellText('x-grid3-td-DescriptionColumn'),
                    unit: cellText('x-grid3-td-UnitColumn'),
                    quantity: cellText('x-grid3-td-QuantityColumn'),
                    exclPrice: cellText('x-grid3-td-ExclPriceColumn'),
                    inclPrice: cellText('x-grid3-td-InclPriceColumn'),
                    vatType: cellText('x-grid3-td-TaxTypeColumn'),
                    discountPercent: cellText('x-grid3-td-DiscPercColumn'),
                    discount: cellText('x-grid3-td-colDiscount'),
                    exclusive: cellText('x-grid3-td-colExclusive'),
                    tax: cellText('x-grid3-td-colTax'),
                    total: cellText('x-grid3-td-colTotal'),
                    homeRateTotal: cellText('x-grid3-td-colHomeRateTotal'),
                    additionalCost: cellText('x-grid3-td-colAdditionalCost')
                };
            })
            .filter(x => x !== null);
    });

    await detailPage.close();
    return lines;
}

async function paginateAndExtract(page) {
    console.error('Reading pagination info...');
    await page.waitForSelector('sage-pagination .pagination, .sage-paging .pagination', {
        timeout: 30000
    }).catch(() => {});

    const info = await getPaginationInfo(page);
    const totalPages = info.totalPages || 1;
    console.error(`Total pages detected: ${totalPages}, total invoices: ${info.totalItems}`);

    const allRows = [];

    for (let p = 1; p <= totalPages; p++) {
        if (p > 1) {
            const ok = await goToPage(page, p);
            if (!ok) break;
        }

        const rows = await extractInvoiceTable(page);
        console.error(`Page ${p}: found ${rows.length} invoice rows.`);

        for (const row of rows) {
            if (row.documentLink) {
                try {
                    row.invoiceDetails = await extractInvoiceLinesFromLink(page, row.documentLink);
                } catch (e) {
                    console.error(
                        `Failed to extract invoice lines for ${row.documentNumber}:`,
                        e && e.message ? e.message : e
                    );
                    row.invoiceDetailsError = e && e.message ? e.message : String(e);
                }
            }
        }

        allRows.push(...rows);
    }

    return allRows;
}

async function main() {
    const browser = await puppeteer.launch({
        headless: true,
        defaultViewport: { width: 1366, height: 768 }
    });

    const page = await browser.newPage();
    page.setDefaultNavigationTimeout(60000);

    try {
        await login(page);
        await goToCustomerTaxInvoices(page);
        const invoices = await paginateAndExtract(page);

        // IMPORTANT:
        // Only this goes to stdout (captured in invoices-with-lines.json)
        console.log(JSON.stringify(invoices, null, 2));
    } catch (err) {
        console.error('Error in main:', err);
        process.exitCode = 1;
    } finally {
        await browser.close();
    }
}

main().catch(err => {
    console.error(err);
    process.exit(1);
});
