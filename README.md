# Sage Accounting Invoice Extractor
This project provides a Node.js automation script that logs into **Sage Business Cloud Accounting ZA**, navigates to **Customer Tax Invoices**, paginates through all invoices, opens each one, extracts all invoice line items, and outputs a clean JSON array.

Only the final JSON is printed to stdout, so you can save it like this:

    node index.js > invoices-with-lines.json

All console logs and progress updates go to stderr so they never corrupt the JSON output.

## Requirements
- Node.js v18+
- npm or yarn
- A Sage Accounting ZA account with invoice access

Dependencies:
- puppeteer-extra
- puppeteer-extra-plugin-stealth
- dotenv

## Installation
    mkdir extract_invoices
    cd extract_invoices
    npm init -y
    npm install puppeteer-extra puppeteer-extra-plugin-stealth dotenv

Update package.json to include:
    {
      "type": "module"
    }

## Environment Variables
Create a .env file:
    SAGE_EMAIL=your-email@example.com
    SAGE_PASSWORD=your-sage-password

## What the Script Does
1. Launches Puppeteer in stealth headless mode.
2. Logs into Sage Accounting.
3. Navigates to Customer Tax Invoices.
4. Reads the total number of invoices from “Display X - Y of Z”.
5. Iterates through every invoice page.
6. Extracts invoice metadata (customer, number, reference, totals, dates).
7. Clicks each invoice link.
8. Extracts line items from the ExtJS grid:
   - Item type
   - Selection
   - Description
   - Quantity
   - Unit price (excl/incl)
   - VAT type
   - VAT amount
   - Total amount
9. Returns an array like:

    [
      {
        "documentNumber": "INV0001286",
        "customerName": "Example",
        "total": "R 580.84",
        "lines": [
          {
            "description": "Captured/received invoices on Prothek",
            "quantity": "1.00",
            "exclusive": "R 505.08",
            "vat": "R 75.76",
            "total": "R 580.84"
          }
        ]
      }
    ]

## Running the Script
To output JSON to a file:
    node index.js > invoices-with-lines.json

To watch real-time debugging:
    node index.js 2>&1 | tee debug.log

That’s it — your exported invoice data will now be fully automated.
