/**
 * Assignment Scenario Tests
 * 
 * These tests verify that the ledger system correctly handles
 * the specific scenario described in the assignment:
 * 
 * 1. Create accounts: Cash(1001 Asset), Bank(1002 Asset), Sales(4001 Revenue), 
 *    Capital(3001 Equity), Rent(5001 Expense)
 * 2. Post entries:
 *    - Seed capital: Dr Cash 100,000; Cr Capital 100,000 (2025-01-01)
 *    - Cash sale: Dr Cash 50,000; Cr Sales 50,000 (2025-01-05)
 *    - Office rent: Dr Rent 20,000; Cr Cash 20,000 (2025-01-07)
 * 3. Verify balances: Cash=130,000, Sales=-50,000, Rent=20,000
 * 4. Verify trial balance totals are balanced
 */

const request = require('supertest');
const app = require('../src/server');

describe('Assignment Scenario Tests', () => {
  const API_KEY = 'dev-api-key-123';
  let createdAccounts = {};
  let journalEntries = [];

  // Test timeout for potentially slow database operations
  jest.setTimeout(30000);

  beforeAll(async () => {
    console.log('Setting up assignment scenario test...');
  });

  afterAll(async () => {
    console.log('Assignment scenario test completed');
  });

  describe('1. Account Creation', () => {
    const requiredAccounts = [
      { code: '1001', name: 'Cash', type: 'ASSET' },
      { code: '1002', name: 'Bank', type: 'ASSET' },
      { code: '4001', name: 'Sales', type: 'REVENUE' },
      { code: '3001', name: 'Capital', type: 'EQUITY' },
      { code: '5001', name: 'Rent Expense', type: 'EXPENSE' }
    ];

    test.each(requiredAccounts)(
      'should create account $code - $name ($type)',
      async (account) => {
        const response = await request(app)
          .post('/api/accounts')
          .set('x-api-key', API_KEY)
          .send(account);

        // Account might already exist from seed, so accept both 201 and 409
        expect([201, 409]).toContain(response.status);
        
        if (response.status === 201) {
          expect(response.body.success).toBe(true);
          expect(response.body.data.code).toBe(account.code);
          expect(response.body.data.name).toBe(account.name);
          expect(response.body.data.type).toBe(account.type);
          createdAccounts[account.code] = response.body.data;
        }

        // If account already exists, fetch it
        if (response.status === 409) {
          const getResponse = await request(app)
            .get(`/api/accounts/${account.code}`)
            .set('x-api-key', API_KEY);
          
          expect(getResponse.status).toBe(200);
          createdAccounts[account.code] = getResponse.body.data;
        }
      }
    );

    test('should list all created accounts', async () => {
      const response = await request(app)
        .get('/api/accounts')
        .set('x-api-key', API_KEY);

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
      expect(Array.isArray(response.body.data)).toBe(true);
      expect(response.body.data.length).toBeGreaterThanOrEqual(5);

      // Verify all required accounts exist
      const accountCodes = response.body.data.map(acc => acc.code);
      expect(accountCodes).toContain('1001');
      expect(accountCodes).toContain('1002');
      expect(accountCodes).toContain('3001');
      expect(accountCodes).toContain('4001');
      expect(accountCodes).toContain('5001');
    });
  });

  describe('2. Journal Entry Creation', () => {
    test('should create seed capital entry: Dr Cash 100,000; Cr Capital 100,000', async () => {
      const entry = {
        date: '2025-01-01',
        narration: 'Seed capital',
        lines: [
          { account_code: '1001', debit: 100000 },
          { account_code: '3001', credit: 100000 }
        ]
      };

      const response = await request(app)
        .post('/api/journal-entries')
        .set('x-api-key', API_KEY)
        .set('idempotency-key', 'test-seed-capital-001')
        .send(entry);

      // Accept both 201 (created) and 200 (duplicate)
      expect([200, 201]).toContain(response.status);
      expect(response.body.success).toBe(true);
      
      const entryData = response.body.data;
      expect(entryData.narration).toBe('Seed capital');
      expect(entryData.totalDebits).toBe(100000);
      expect(entryData.totalCredits).toBe(100000);
      expect(entryData.isBalanced).toBe(true);
      expect(entryData.lines).toHaveLength(2);

      journalEntries.push(entryData);
    });

    test('should create cash sale entry: Dr Cash 50,000; Cr Sales 50,000', async () => {
      const entry = {
        date: '2025-01-05',
        narration: 'Cash sale',
        lines: [
          { account_code: '1001', debit: 50000 },
          { account_code: '4001', credit: 50000 }
        ]
      };

      const response = await request(app)
        .post('/api/journal-entries')
        .set('x-api-key', API_KEY)
        .set('idempotency-key', 'test-cash-sale-001')
        .send(entry);

      expect([200, 201]).toContain(response.status);
      expect(response.body.success).toBe(true);
      
      const entryData = response.body.data;
      expect(entryData.narration).toBe('Cash sale');
      expect(entryData.totalDebits).toBe(50000);
      expect(entryData.totalCredits).toBe(50000);
      expect(entryData.isBalanced).toBe(true);

      journalEntries.push(entryData);
    });

    test('should create office rent entry: Dr Rent 20,000; Cr Cash 20,000', async () => {
      const entry = {
        date: '2025-01-07',
        narration: 'Office rent',
        lines: [
          { account_code: '5001', debit: 20000 },
          { account_code: '1001', credit: 20000 }
        ]
      };

      const response = await request(app)
        .post('/api/journal-entries')
        .set('x-api-key', API_KEY)
        .set('idempotency-key', 'test-office-rent-001')
        .send(entry);

      expect([200, 201]).toContain(response.status);
      expect(response.body.success).toBe(true);
      
      const entryData = response.body.data;
      expect(entryData.narration).toBe('Office rent');
      expect(entryData.totalDebits).toBe(20000);
      expect(entryData.totalCredits).toBe(20000);
      expect(entryData.isBalanced).toBe(true);

      journalEntries.push(entryData);
    });

    test('should prevent duplicate entries with same idempotency key', async () => {
      const entry = {
        date: '2025-01-07',
        narration: 'Office rent',
        lines: [
          { account_code: '5001', debit: 20000 },
          { account_code: '1001', credit: 20000 }
        ]
      };

      // Try to create the same entry again with the same idempotency key
      const response = await request(app)
        .post('/api/journal-entries')
        .set('x-api-key', API_KEY)
        .set('idempotency-key', 'test-office-rent-001')
        .send(entry);

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
      expect(response.body.isDuplicate).toBe(true);
    });

    test('should reject entry with different body using same idempotency key', async () => {
      const differentEntry = {
        date: '2025-01-07',
        narration: 'Different narration',
        lines: [
          { account_code: '5001', debit: 15000 },
          { account_code: '1001', credit: 15000 }
        ]
      };

      const response = await request(app)
        .post('/api/journal-entries')
        .set('x-api-key', API_KEY)
        .set('idempotency-key', 'test-office-rent-001')
        .send(differentEntry);

      expect(response.status).toBe(409);
      expect(response.body.error).toContain('Idempotency key conflict');
    });

    test('should reject unbalanced journal entry', async () => {
      const unbalancedEntry = {
        date: '2025-01-08',
        narration: 'Unbalanced entry (should fail)',
        lines: [
          { account_code: '1001', debit: 100000 },
          { account_code: '3001', credit: 50000 }  // Unbalanced!
        ]
      };

      const response = await request(app)
        .post('/api/journal-entries')
        .set('x-api-key', API_KEY)
        .set('idempotency-key', 'test-unbalanced-001')
        .send(unbalancedEntry);

      expect(response.status).toBe(400);
      expect(response.body.error).toContain('validation failed');
    });

    test('should reject entry with invalid account code', async () => {
      const invalidEntry = {
        date: '2025-01-08',
        narration: 'Invalid account entry (should fail)',
        lines: [
          { account_code: '9999', debit: 10000 },  // Non-existent account
          { account_code: '1001', credit: 10000 }
        ]
      };

      const response = await request(app)
        .post('/api/journal-entries')
        .set('x-api-key', API_KEY)
        .set('idempotency-key', 'test-invalid-account-001')
        .send(invalidEntry);

      expect(response.status).toBe(400);
      expect(response.body.error).toContain('Invalid account codes');
    });
  });

  describe('3. Account Balance Verification', () => {
    test('should verify Cash balance = 130,000', async () => {
      const response = await request(app)
        .get('/api/accounts/1001/balance?as_of=2025-01-31')
        .set('x-api-key', API_KEY);

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
      expect(response.body.data.accountCode).toBe('1001');
      expect(response.body.data.balance.rawBalance).toBe(130000);
      
      // For ASSET accounts, positive raw balance means debit balance (normal)
      expect(response.body.data.balance.normalizedBalance).toBe(130000);
      expect(response.body.data.balance.isNormalBalance).toBe(true);
    });

    test('should verify Sales balance = -50,000 (credit normal)', async () => {
      const response = await request(app)
        .get('/api/accounts/4001/balance?as_of=2025-01-31')
        .set('x-api-key', API_KEY);

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
      expect(response.body.data.accountCode).toBe('4001');
      expect(response.body.data.balance.rawBalance).toBe(-50000);
      
      // For REVENUE accounts, negative raw balance means credit balance (normal)
      expect(response.body.data.balance.normalizedBalance).toBe(50000);
      expect(response.body.data.balance.isNormalBalance).toBe(true);
      expect(response.body.data.balance.balanceType).toBe('CREDIT');
    });

    test('should verify Rent Expense balance = 20,000', async () => {
      const response = await request(app)
        .get('/api/accounts/5001/balance?as_of=2025-01-31')
        .set('x-api-key', API_KEY);

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
      expect(response.body.data.accountCode).toBe('5001');
      expect(response.body.data.balance.rawBalance).toBe(20000);
      
      // For EXPENSE accounts, positive raw balance means debit balance (normal)
      expect(response.body.data.balance.normalizedBalance).toBe(20000);
      expect(response.body.data.balance.isNormalBalance).toBe(true);
    });

    test('should verify Capital balance = -100,000 (credit normal)', async () => {
      const response = await request(app)
        .get('/api/accounts/3001/balance?as_of=2025-01-31')
        .set('x-api-key', API_KEY);

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
      expect(response.body.data.accountCode).toBe('3001');
      expect(response.body.data.balance.rawBalance).toBe(-100000);
      
      // For EQUITY accounts, negative raw balance means credit balance (normal)
      expect(response.body.data.balance.normalizedBalance).toBe(100000);
      expect(response.body.data.balance.isNormalBalance).toBe(true);
      expect(response.body.data.balance.balanceType).toBe('CREDIT');
    });

    test('should verify Bank balance = 0 (no transactions)', async () => {
      const response = await request(app)
        .get('/api/accounts/1002/balance?as_of=2025-01-31')
        .set('x-api-key', API_KEY);

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
      expect(response.body.data.accountCode).toBe('1002');
      expect(response.body.data.balance.rawBalance).toBe(0);
      expect(response.body.data.balance.normalizedBalance).toBe(0);
    });
  });

  describe('4. Trial Balance Verification', () => {
    test('should generate balanced trial balance for January 2025', async () => {
      const response = await request(app)
        .get('/api/reports/trial-balance?from=2025-01-01&to=2025-01-31')
        .set('x-api-key', API_KEY);

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
      
      const trialBalance = response.body.data;
      
      // Verify totals are balanced
      expect(trialBalance.totals.balanced).toBe(true);
      expect(trialBalance.totals.debits).toBe(trialBalance.totals.credits);
      expect(trialBalance.totals.debits).toBe(170000); // 100k + 50k + 20k
      expect(trialBalance.totals.credits).toBe(170000); // 100k + 50k + 20k
      
      // Verify accounts are present
      const accounts = trialBalance.accounts;
      expect(accounts.length).toBeGreaterThanOrEqual(4);
      
      // Find specific accounts and verify their balances
      const cashAccount = accounts.find(acc => acc.code === '1001');
      const salesAccount = accounts.find(acc => acc.code === '4001');
      const rentAccount = accounts.find(acc => acc.code === '5001');
      const capitalAccount = accounts.find(acc => acc.code === '3001');
      
      expect(cashAccount).toBeDefined();
      expect(cashAccount.debits).toBe(150000); // 100k + 50k
      expect(cashAccount.credits).toBe(20000);  // 20k
      expect(cashAccount.balance).toBe(130000); // 150k - 20k
      
      expect(salesAccount).toBeDefined();
      expect(salesAccount.debits).toBe(0);
      expect(salesAccount.credits).toBe(50000);
      expect(salesAccount.balance).toBe(-50000);
      
      expect(rentAccount).toBeDefined();
      expect(rentAccount.debits).toBe(20000);
      expect(rentAccount.credits).toBe(0);
      expect(rentAccount.balance).toBe(20000);
      
      expect(capitalAccount).toBeDefined();
      expect(capitalAccount.debits).toBe(0);
      expect(capitalAccount.credits).toBe(100000);
      expect(capitalAccount.balance).toBe(-100000);
    });

    test('should generate trial balance with account type filtering', async () => {
      const response = await request(app)
        .get('/api/reports/trial-balance?from=2025-01-01&to=2025-01-31&account_type=ASSET')
        .set('x-api-key', API_KEY);

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
      
      const trialBalance = response.body.data;
      
      // Should only include ASSET accounts
      expect(trialBalance.accounts.every(acc => acc.type === 'ASSET')).toBe(true);
      
      // Should include Cash account with correct balance
      const cashAccount = trialBalance.accounts.find(acc => acc.code === '1001');
      expect(cashAccount).toBeDefined();
      expect(cashAccount.balance).toBe(130000);
    });

    test('should handle empty date ranges gracefully', async () => {
      const response = await request(app)
        .get('/api/reports/trial-balance?from=2025-02-01&to=2025-02-28')
        .set('x-api-key', API_KEY);

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
      
      const trialBalance = response.body.data;
      expect(trialBalance.totals.debits).toBe(0);
      expect(trialBalance.totals.credits).toBe(0);
      expect(trialBalance.totals.balanced).toBe(true);
    });
  });

  describe('5. Additional Functionality Tests', () => {
    test('should fetch specific journal entry by ID', async () => {
      if (journalEntries.length > 0) {
        const entryId = journalEntries[0].id;
        
        const response = await request(app)
          .get(`/api/journal-entries/${entryId}`)
          .set('x-api-key', API_KEY);

        expect(response.status).toBe(200);
        expect(response.body.success).toBe(true);
        expect(response.body.data.id).toBe(entryId);
        expect(response.body.data.isBalanced).toBe(true);
      }
    });

    test('should list journal entries with date filtering', async () => {
      const response = await request(app)
        .get('/api/journal-entries?from_date=2025-01-01&to_date=2025-01-31')
        .set('x-api-key', API_KEY);

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
      expect(Array.isArray(response.body.data)).toBe(true);
      expect(response.body.data.length).toBeGreaterThanOrEqual(3);
    });

    test('should generate account activity report', async () => {
      const response = await request(app)
        .get('/api/reports/account-activity?account_code=1001&from=2025-01-01&to=2025-01-31')
        .set('x-api-key', API_KEY);

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
      
      const report = response.body.data;
      expect(report.account.code).toBe('1001');
      expect(report.account.name).toBe('Cash');
      expect(report.balances.closing).toBe(130000);
      expect(report.transactions.length).toBeGreaterThanOrEqual(3);
    });

    test('should generate system summary', async () => {
      const response = await request(app)
        .get('/api/reports/summary?as_of=2025-01-31')
        .set('x-api-key', API_KEY);

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
      
      const summary = response.body.data;
      expect(summary.accounts.total).toBeGreaterThanOrEqual(5);
      expect(summary.transactions.totalEntries).toBeGreaterThanOrEqual(3);
      expect(summary.systemHealth.dataIntegrity.accountingEquationBalanced).toBe(true);
    });

    test('should create and verify a reversal entry', async () => {
      // First create an entry to reverse
      const originalEntry = {
        date: '2025-01-10',
        narration: 'Entry to be reversed',
        lines: [
          { account_code: '1001', debit: 5000 },
          { account_code: '5001', credit: 5000 }
        ]
      };

      const createResponse = await request(app)
        .post('/api/journal-entries')
        .set('x-api-key', API_KEY)
        .set('idempotency-key', 'test-reversal-original')
        .send(originalEntry);

      expect([200, 201]).toContain(createResponse.status);
      const entryId = createResponse.body.data.id;

      // Now create the reversal
      const reversalResponse = await request(app)
        .post(`/api/journal-entries/${entryId}/reverse`)
        .set('x-api-key', API_KEY)
        .send({
          reason: 'Test reversal',
          date: '2025-01-11'
        });

      expect(reversalResponse.status).toBe(201);
      expect(reversalResponse.body.success).toBe(true);
      
      const reversalData = reversalResponse.body.data;
      expect(reversalData.originalEntryId).toBe(entryId);
      expect(reversalData.reversalReason).toBe('Test reversal');
      expect(reversalData.isBalanced).toBe(true);
      
      // Verify the reversal flipped the amounts
      expect(reversalData.lines[0].debitCents).toBe(0);
      expect(reversalData.lines[0].creditCents).toBe(5000);
      expect(reversalData.lines[1].debitCents).toBe(5000);
      expect(reversalData.lines[1].creditCents).toBe(0);
    });

    test('should prevent reversing an already reversed entry', async () => {
      // Try to reverse an entry that's already been reversed
      const originalEntry = {
        date: '2025-01-12',
        narration: 'Another entry to reverse',
        lines: [
          { account_code: '1001', debit: 3000 },
          { account_code: '5001', credit: 3000 }
        ]
      };

      const createResponse = await request(app)
        .post('/api/journal-entries')
        .set('x-api-key', API_KEY)
        .set('idempotency-key', 'test-double-reversal-original')
        .send(originalEntry);

      expect([200, 201]).toContain(createResponse.status);
      const entryId = createResponse.body.data.id;

      // First reversal
      const firstReversalResponse = await request(app)
        .post(`/api/journal-entries/${entryId}/reverse`)
        .set('x-api-key', API_KEY)
        .send({
          reason: 'First reversal',
          date: '2025-01-13'
        });

      expect([200, 201]).toContain(firstReversalResponse.status);

      // Attempt second reversal (should fail)
      const secondReversalResponse = await request(app)
        .post(`/api/journal-entries/${entryId}/reverse`)
        .set('x-api-key', API_KEY)
        .send({
          reason: 'Second reversal attempt',
          date: '2025-01-14'
        });

      expect(secondReversalResponse.status).toBe(400);
      expect(secondReversalResponse.body.code).toBe('ALREADY_REVERSED');
    });
  });

  describe('6. Authentication and Error Handling', () => {
    test('should reject requests without API key', async () => {
      const response = await request(app)
        .get('/api/accounts');

      expect(response.status).toBe(401);
      expect(response.body.error).toContain('Authentication required');
    });

    test('should reject requests with invalid API key', async () => {
      const response = await request(app)
        .get('/api/accounts')
        .set('x-api-key', 'invalid-key');

      expect(response.status).toBe(401);
      expect(response.body.error).toContain('Authentication failed');
    });

    test('should handle 404 for non-existent routes', async () => {
      const response = await request(app)
        .get('/api/non-existent-route')
        .set('x-api-key', API_KEY);

      expect(response.status).toBe(404);
      expect(response.body.error).toContain('Route not found');
    });

    test('should validate required fields in journal entries', async () => {
      const invalidEntry = {
        // Missing required fields
        narration: 'Invalid entry',
        lines: []
      };

      const response = await request(app)
        .post('/api/journal-entries')
        .set('x-api-key', API_KEY)
        .send(invalidEntry);

      expect(response.status).toBe(400);
      expect(response.body.error).toContain('Validation failed');
    });

    test('should handle malformed JSON gracefully', async () => {
      const response = await request(app)
        .post('/api/accounts')
        .set('x-api-key', API_KEY)
        .set('Content-Type', 'application/json')
        .send('invalid json {');

      expect(response.status).toBe(400);
      expect(response.body.code).toBe('INVALID_JSON');
    });
  });

  describe('7. Performance and Edge Cases', () => {
    test('should handle large journal entries efficiently', async () => {
      const largeEntry = {
        date: '2025-01-15',
        narration: 'Large entry with multiple lines',
        lines: [
          { account_code: '1001', debit: 100000 },
          { account_code: '1002', debit: 50000 },
          { account_code: '4001', credit: 75000 },
          { account_code: '3001', credit: 75000 }
        ]
      };

      const response = await request(app)
        .post('/api/journal-entries')
        .set('x-api-key', API_KEY)
        .set('idempotency-key', 'test-large-entry')
        .send(largeEntry);

      expect([200, 201]).toContain(response.status);
      if (response.status === 201) {
        expect(response.body.data.isBalanced).toBe(true);
        expect(response.body.data.lines.length).toBe(4);
      }
    });

    test('should handle concurrent requests with different idempotency keys', async () => {
      const entry1 = {
        date: '2025-01-16',
        narration: 'Concurrent entry 1',
        lines: [
          { account_code: '1001', debit: 1000 },
          { account_code: '5001', credit: 1000 }
        ]
      };

      const entry2 = {
        date: '2025-01-16',
        narration: 'Concurrent entry 2',
        lines: [
          { account_code: '1002', debit: 2000 },
          { account_code: '5001', credit: 2000 }
        ]
      };

      const [response1, response2] = await Promise.all([
        request(app)
          .post('/api/journal-entries')
          .set('x-api-key', API_KEY)
          .set('idempotency-key', 'concurrent-test-1')
          .send(entry1),
        request(app)
          .post('/api/journal-entries')
          .set('x-api-key', API_KEY)
          .set('idempotency-key', 'concurrent-test-2')
          .send(entry2)
      ]);

      expect([200, 201]).toContain(response1.status);
      expect([200, 201]).toContain(response2.status);
      expect(response1.body.success).toBe(true);
      expect(response2.body.success).toBe(true);
    });

    test('should maintain data consistency under stress', async () => {
      // Create multiple small entries rapidly
      const entries = Array(5).fill(0).map((_, i) => ({
        date: '2025-01-17',
        narration: `Stress test entry ${i + 1}`,
        lines: [
          { account_code: '1001', debit: 100 * (i + 1) },
          { account_code: '5001', credit: 100 * (i + 1) }
        ]
      }));

      const promises = entries.map((entry, i) => 
        request(app)
          .post('/api/journal-entries')
          .set('x-api-key', API_KEY)
          .set('idempotency-key', `stress-test-${i}`)
          .send(entry)
      );

      const responses = await Promise.all(promises);
      
      // All should succeed or be duplicates
      responses.forEach(response => {
        expect([200, 201]).toContain(response.status);
        if (response.status === 201) {
          expect(response.body.data.isBalanced).toBe(true);
        }
      });
    });
  });
});

describe('Health Check and Documentation', () => {
  test('should return healthy status', async () => {
    const response = await request(app).get('/health');

    expect(response.status).toBe(200);
    expect(response.body.status).toBe('healthy');
    expect(response.body.timestamp).toBeDefined();
    expect(response.body.uptime).toBeDefined();
  });

  test('should return API status and endpoints', async () => {
    const response = await request(app).get('/status');

    expect(response.status).toBe(200);
    expect(response.body.service).toBe('Double-Entry Ledger API');
    expect(response.body.status).toBe('operational');
    expect(response.body.endpoints).toBeDefined();
    expect(response.body.endpoints.accounts).toBe('/api/accounts');
    expect(response.body.endpoints.journalEntries).toBe('/api/journal-entries');
    expect(response.body.endpoints.reports).toBe('/api/reports');
  });

  test('should return API documentation', async () => {
    const response = await request(app).get('/api/docs');

    expect(response.status).toBe(200);
    expect(response.body.openapi).toBe('3.0.0');
    expect(response.body.info.title).toBe('Double-Entry Ledger API');
    expect(response.body.paths).toBeDefined();
    expect(response.body.components.securitySchemes.ApiKeyAuth).toBeDefined();
  });

  test('should include all major endpoints in documentation', async () => {
    const response = await request(app).get('/api/docs');

    expect(response.status).toBe(200);
    
    const paths = response.body.paths;
    expect(paths['/api/accounts']).toBeDefined();
    expect(paths['/api/accounts/{code}']).toBeDefined();
    expect(paths['/api/accounts/{code}/balance']).toBeDefined();
    expect(paths['/api/journal-entries']).toBeDefined();
    expect(paths['/api/journal-entries/{id}']).toBeDefined();
    expect(paths['/api/reports/trial-balance']).toBeDefined();
  });

  test('should handle CORS headers properly', async () => {
    const response = await request(app)
      .options('/api/accounts')
      .set('Origin', 'http://localhost:3000')
      .set('Access-Control-Request-Method', 'POST');

    expect([200, 204]).toContain(response.status);
  });

  test('should include security headers', async () => {
    const response = await request(app).get('/health');

    expect(response.status).toBe(200);
    // Check for basic security headers set by helmet
    expect(response.headers['x-content-type-options']).toBeDefined();
  });
});

describe('Final Integration Test', () => {
  const API_KEY = 'dev-api-key-123';

  test('should complete full accounting cycle successfully', async () => {
    console.log('Running final integration test - complete accounting cycle');

    // 1. Verify system is healthy
    const healthResponse = await request(app).get('/health');
    expect(healthResponse.status).toBe(200);

    // 2. List accounts to ensure setup is complete
    const accountsResponse = await request(app)
      .get('/api/accounts')
      .set('x-api-key', API_KEY);
    
    expect(accountsResponse.status).toBe(200);
    expect(accountsResponse.body.data.length).toBeGreaterThan(0);

    // 3. Create a complete business transaction cycle
    const businessCycleEntries = [
      {
        key: 'integration-purchase-inventory',
        entry: {
          date: '2025-01-20',
          narration: 'Purchase inventory on credit',
          reference: 'PO-100',
          lines: [
            { account_code: '1200', debit: 50000 }, // Inventory
            { account_code: '2001', credit: 50000 }  // Accounts Payable
          ]
        }
      },
      {
        key: 'integration-sale-inventory',
        entry: {
          date: '2025-01-22',
          narration: 'Sell inventory for cash',
          reference: 'SALE-100',
          lines: [
            { account_code: '1001', debit: 75000 }, // Cash
            { account_code: '4001', credit: 75000 } // Sales Revenue
          ]
        }
      },
      {
        key: 'integration-cost-of-sales',
        entry: {
          date: '2025-01-22',
          narration: 'Record cost of goods sold',
          reference: 'COGS-100',
          lines: [
            { account_code: '5001', debit: 50000 }, // Cost of Goods Sold
            { account_code: '1200', credit: 50000 }  // Inventory
          ]
        }
      },
      {
        key: 'integration-pay-supplier',
        entry: {
          date: '2025-01-25',
          narration: 'Pay supplier',
          reference: 'PMT-100',
          lines: [
            { account_code: '2001', debit: 50000 }, // Accounts Payable
            { account_code: '1001', credit: 50000 }  // Cash
          ]
        }
      }
    ];

    // Create all entries
    for (const { key, entry } of businessCycleEntries) {
      const response = await request(app)
        .post('/api/journal-entries')
        .set('x-api-key', API_KEY)
        .set('idempotency-key', key)
        .send(entry);

      expect([200, 201]).toContain(response.status);
      expect(response.body.success).toBe(true);
      
      if (response.status === 201) {
        expect(response.body.data.isBalanced).toBe(true);
        console.log(`✅ Created: ${entry.narration}`);
      } else {
        console.log(`ℹ️ Already exists: ${entry.narration}`);
      }
    }

    // 4. Verify final balances make sense
    const finalBalances = await Promise.all([
      request(app).get('/api/accounts/1001/balance?as_of=2025-01-31').set('x-api-key', API_KEY), // Cash
      request(app).get('/api/accounts/1200/balance?as_of=2025-01-31').set('x-api-key', API_KEY), // Inventory
      request(app).get('/api/accounts/2001/balance?as_of=2025-01-31').set('x-api-key', API_KEY), // Accounts Payable
      request(app).get('/api/accounts/4001/balance?as_of=2025-01-31').set('x-api-key', API_KEY), // Sales Revenue
      request(app).get('/api/accounts/5001/balance?as_of=2025-01-31').set('x-api-key', API_KEY)  // Cost of Goods Sold
    ]);

    finalBalances.forEach(response => {
      expect(response.status).toBe(200);
      console.log(`Account ${response.body.data.accountCode} (${response.body.data.accountName}): ${response.body.data.balance.displayBalance}`);
    });

    // 5. Generate final trial balance
    const trialBalanceResponse = await request(app)
      .get('/api/reports/trial-balance?from=2025-01-01&to=2025-01-31')
      .set('x-api-key', API_KEY);

    expect(trialBalanceResponse.status).toBe(200);
    expect(trialBalanceResponse.body.data.totals.balanced).toBe(true);

    console.log(`✅ Final trial balance: Debits ${trialBalanceResponse.body.data.totals.debits} = Credits ${trialBalanceResponse.body.data.totals.credits}`);

    // 6. Test system summary
    const summaryResponse = await request(app)
      .get('/api/reports/summary?as_of=2025-01-31')
      .set('x-api-key', API_KEY);

    expect(summaryResponse.status).toBe(200);
    expect(summaryResponse.body.data.systemHealth.dataIntegrity.accountingEquationBalanced).toBe(true);

    console.log('✅ Full integration test completed successfully!');
    console.log('✅ Assignment requirements verified!');
  }, 60000); // Extended timeout for integration test
});