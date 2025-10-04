/**
 * Database Seed Script for Double-Entry Ledger System
 * 
 * This script populates the database with:
 * - Chart of accounts (standard accounting structure)
 * - API keys for development and testing
 * - Sample journal entries for testing (optional)
 * 
 * Run with: npm run db:seed
 */

const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

// Standard chart of accounts for a small business
const CHART_OF_ACCOUNTS = [
  // ASSETS (1000-1999)
  { code: '1001', name: 'Cash', type: 'ASSET' },
  { code: '1002', name: 'Checking Account', type: 'ASSET' },
  { code: '1003', name: 'Savings Account', type: 'ASSET' },
  { code: '1100', name: 'Accounts Receivable', type: 'ASSET' },
  { code: '1200', name: 'Inventory', type: 'ASSET' },
  { code: '1300', name: 'Prepaid Expenses', type: 'ASSET' },
  { code: '1400', name: 'Equipment', type: 'ASSET' },
  { code: '1450', name: 'Accumulated Depreciation - Equipment', type: 'ASSET' },
  { code: '1500', name: 'Furniture & Fixtures', type: 'ASSET' },
  { code: '1550', name: 'Accumulated Depreciation - Furniture', type: 'ASSET' },

  // LIABILITIES (2000-2999)
  { code: '2001', name: 'Accounts Payable', type: 'LIABILITY' },
  { code: '2100', name: 'Accrued Liabilities', type: 'LIABILITY' },
  { code: '2200', name: 'Notes Payable - Short Term', type: 'LIABILITY' },
  { code: '2300', name: 'Payroll Liabilities', type: 'LIABILITY' },
  { code: '2400', name: 'Sales Tax Payable', type: 'LIABILITY' },
  { code: '2500', name: 'Bank Loan', type: 'LIABILITY' },
  { code: '2600', name: 'Credit Card Payable', type: 'LIABILITY' },

  // EQUITY (3000-3999)
  { code: '3001', name: 'Owner Capital', type: 'EQUITY' },
  { code: '3100', name: 'Retained Earnings', type: 'EQUITY' },
  { code: '3200', name: 'Owner Drawings', type: 'EQUITY' },

  // REVENUE (4000-4999)
  { code: '4001', name: 'Sales Revenue', type: 'REVENUE' },
  { code: '4100', name: 'Service Revenue', type: 'REVENUE' },
  { code: '4200', name: 'Interest Revenue', type: 'REVENUE' },
  { code: '4300', name: 'Other Revenue', type: 'REVENUE' },

  // EXPENSES (5000-5999)
  { code: '5001', name: 'Cost of Goods Sold', type: 'EXPENSE' },
  { code: '5100', name: 'Rent Expense', type: 'EXPENSE' },
  { code: '5200', name: 'Utilities Expense', type: 'EXPENSE' },
  { code: '5300', name: 'Salary Expense', type: 'EXPENSE' },
  { code: '5400', name: 'Office Supplies Expense', type: 'EXPENSE' },
  { code: '5500', name: 'Marketing Expense', type: 'EXPENSE' },
  { code: '5600', name: 'Insurance Expense', type: 'EXPENSE' },
  { code: '5700', name: 'Depreciation Expense', type: 'EXPENSE' },
  { code: '5800', name: 'Interest Expense', type: 'EXPENSE' },
  { code: '5900', name: 'Miscellaneous Expense', type: 'EXPENSE' },
];

// API keys for different environments
const API_KEYS = [
  {
    key: 'dev-api-key-123',
    name: 'Development API Key',
    description: 'Primary API key for development and testing',
    dailyLimit: 10000,
    isActive: true
  },
  {
    key: 'test-api-key-456',
    name: 'Test Suite API Key',
    description: 'API key specifically for automated testing',
    dailyLimit: 50000,
    isActive: true
  },
  {
    key: 'demo-api-key-789',
    name: 'Demo API Key',
    description: 'API key for demonstrations and examples',
    dailyLimit: 1000,
    isActive: true
  }
];

// Sample journal entries for testing (based on assignment requirements)
const SAMPLE_ENTRIES = [
  {
    date: '2025-01-01',
    narration: 'Initial capital investment',
    reference: 'STARTUP-001',
    lines: [
      { account_code: '1001', debit: 100000, credit: 0 }, // Cash
      { account_code: '3001', debit: 0, credit: 100000 }  // Owner Capital
    ]
  },
  {
    date: '2025-01-02',
    narration: 'Purchase of office equipment',
    reference: 'PO-001',
    lines: [
      { account_code: '1400', debit: 25000, credit: 0 },  // Equipment
      { account_code: '1001', debit: 0, credit: 25000 }   // Cash
    ]
  },
  {
    date: '2025-01-05',
    narration: 'Cash sale to customer',
    reference: 'SALE-001',
    lines: [
      { account_code: '1001', debit: 50000, credit: 0 },  // Cash
      { account_code: '4001', debit: 0, credit: 50000 }   // Sales Revenue
    ]
  },
  {
    date: '2025-01-07',
    narration: 'Monthly office rent payment',
    reference: 'RENT-JAN-2025',
    lines: [
      { account_code: '5100', debit: 20000, credit: 0 },  // Rent Expense
      { account_code: '1001', debit: 0, credit: 20000 }   // Cash
    ]
  },
  {
    date: '2025-01-10',
    narration: 'Service provided on credit',
    reference: 'INV-001',
    lines: [
      { account_code: '1100', debit: 30000, credit: 0 },  // Accounts Receivable
      { account_code: '4100', debit: 0, credit: 30000 }   // Service Revenue
    ]
  }
];

async function main() {
  console.log('🌱 Starting database seeding...');
  console.log('================================');

  try {
    // Clean up existing data (optional - comment out if you want to preserve data)
    if (process.env.RESET_DATABASE === 'true') {
      console.log('🗑️  Cleaning existing data...');
      await prisma.journalLine.deleteMany();
      await prisma.journalEntry.deleteMany();
      await prisma.idempotencyKey.deleteMany();
      await prisma.account.deleteMany();
      await prisma.apiKey.deleteMany();
      console.log('✅ Existing data cleaned');
    }

    // Create chart of accounts
    console.log('📊 Creating chart of accounts...');
    let accountsCreated = 0;
    let accountsSkipped = 0;

    for (const account of CHART_OF_ACCOUNTS) {
      try {
        await prisma.account.upsert({
          where: { code: account.code },
          update: {
            name: account.name,
            type: account.type,
            isActive: true
          },
          create: {
            code: account.code,
            name: account.name,
            type: account.type,
            isActive: true
          }
        });
        console.log(`  ✅ ${account.code} - ${account.name} (${account.type})`);
        accountsCreated++;
      } catch (error) {
        console.log(`  ❌ Failed to create ${account.code}: ${error.message}`);
        accountsSkipped++;
      }
    }

    console.log(`📊 Chart of accounts completed: ${accountsCreated} created, ${accountsSkipped} skipped`);

    // Create API keys
    console.log('🔑 Creating API keys...');
    let keysCreated = 0;

    for (const apiKey of API_KEYS) {
      try {
        await prisma.apiKey.upsert({
          where: { key: apiKey.key },
          update: {
            name: apiKey.name,
            description: apiKey.description,
            dailyLimit: apiKey.dailyLimit,
            isActive: apiKey.isActive
          },
          create: {
            key: apiKey.key,
            name: apiKey.name,
            description: apiKey.description,
            dailyLimit: apiKey.dailyLimit,
            isActive: apiKey.isActive
          }
        });
        console.log(`  ✅ ${apiKey.name}: ${apiKey.key}`);
        keysCreated++;
      } catch (error) {
        console.log(`  ❌ Failed to create API key ${apiKey.name}: ${error.message}`);
      }
    }

    console.log(`🔑 API keys completed: ${keysCreated} created`);

    // Create sample journal entries (optional)
    const createSampleEntries = process.env.CREATE_SAMPLE_ENTRIES === 'true' || process.argv.includes('--sample-entries');
    
    if (createSampleEntries) {
      console.log('📝 Creating sample journal entries...');
      let entriesCreated = 0;

      // Create account mapping
      const accounts = await prisma.account.findMany();
      const accountMap = {};
      accounts.forEach(account => {
        accountMap[account.code] = account.id;
      });

      for (const [index, entry] of SAMPLE_ENTRIES.entries()) {
        try {
          // Validate all accounts exist
          const missingAccounts = entry.lines
            .map(line => line.account_code)
            .filter(code => !accountMap[code]);

          if (missingAccounts.length > 0) {
            console.log(`  ❌ Entry ${index + 1}: Missing accounts: ${missingAccounts.join(', ')}`);
            continue;
          }

          // Validate double-entry (debits = credits)
          const totalDebits = entry.lines.reduce((sum, line) => sum + line.debit, 0);
          const totalCredits = entry.lines.reduce((sum, line) => sum + line.credit, 0);

          if (totalDebits !== totalCredits) {
            console.log(`  ❌ Entry ${index + 1}: Unbalanced - Debits: ${totalDebits}, Credits: ${totalCredits}`);
            continue;
          }

          // Create the journal entry
          const journalEntry = await prisma.journalEntry.create({
            data: {
              entryNumber: `SEED-${String(index + 1).padStart(3, '0')}`,
              date: new Date(entry.date),
              narration: entry.narration,
              reference: entry.reference,
              postedBy: 'SEED_SCRIPT',
              lines: {
                create: entry.lines.map((line, lineIndex) => ({
                  accountId: accountMap[line.account_code],
                  debitCents: line.debit,
                  creditCents: line.credit,
                  lineIndex,
                  description: `Seed entry line ${lineIndex + 1}`
                }))
              }
            },
            include: {
              lines: {
                include: {
                  account: true
                }
              }
            }
          });

          console.log(`  ✅ ${journalEntry.entryNumber}: ${entry.narration} (₹${totalDebits / 100})`);
          entriesCreated++;

        } catch (error) {
          console.log(`  ❌ Entry ${index + 1}: ${error.message}`);
        }
      }

      console.log(`📝 Sample entries completed: ${entriesCreated} created`);
    }

    // Display summary
    console.log('');
    console.log('🎉 Database seeding completed successfully!');
    console.log('==========================================');
    
    const finalStats = {
      accounts: await prisma.account.count(),
      apiKeys: await prisma.apiKey.count(),
      journalEntries: await prisma.journalEntry.count(),
      journalLines: await prisma.journalLine.count()
    };

    console.log('📊 Final Statistics:');
    console.log(`   • Accounts: ${finalStats.accounts}`);
    console.log(`   • API Keys: ${finalStats.apiKeys}`);
    console.log(`   • Journal Entries: ${finalStats.journalEntries}`);
    console.log(`   • Journal Lines: ${finalStats.journalLines}`);
    console.log('');
    
    console.log('🚀 Ready to use:');
    console.log('   • Start server: npm run dev');
    console.log('   • View database: npx prisma studio');
    console.log('   • Run tests: npm test');
    console.log('');
    
    console.log('🔧 API Keys for testing:');
    API_KEYS.forEach(key => {
      console.log(`   • ${key.name}: ${key.key}`);
    });
    console.log('');
    
    console.log('💡 Quick test:');
    console.log(`curl -H "x-api-key: dev-api-key-123" http://localhost:3000/api/accounts`);

  } catch (error) {
    console.error('💥 Seeding failed:', error);
    throw error;
  }
}

// Helper function to create additional sample entries
async function createAdditionalSampleEntries() {
  console.log('📝 Creating additional sample entries...');
  
  const additionalEntries = [
    {
      date: '2025-01-15',
      narration: 'Payment from customer',
      reference: 'PMT-001',
      lines: [
        { account_code: '1001', debit: 30000, credit: 0 },   // Cash
        { account_code: '1100', debit: 0, credit: 30000 }    // Accounts Receivable
      ]
    },
    {
      date: '2025-01-20',
      narration: 'Utility bill payment',
      reference: 'UTIL-JAN-2025',
      lines: [
        { account_code: '5200', debit: 5000, credit: 0 },    // Utilities Expense
        { account_code: '1001', debit: 0, credit: 5000 }     // Cash
      ]
    },
    {
      date: '2025-01-25',
      narration: 'Purchase supplies on credit',
      reference: 'PO-002',
      lines: [
        { account_code: '5400', debit: 3000, credit: 0 },    // Office Supplies Expense
        { account_code: '2001', debit: 0, credit: 3000 }     // Accounts Payable
      ]
    }
  ];

  // Implementation would be similar to the main sample entries creation
  console.log(`📝 Would create ${additionalEntries.length} additional entries`);
}

// Run the seeding
main()
  .then(async () => {
    await prisma.$disconnect();
    console.log('🔌 Database connection closed');
    process.exit(0);
  })
  .catch(async (e) => {
    console.error('💥 Seed script error:', e);
    await prisma.$disconnect();
    process.exit(1);
  });

module.exports = { main, CHART_OF_ACCOUNTS, API_KEYS, SAMPLE_ENTRIES };