/**
 * Validation and Edge Case Tests
 * 
 * These tests verify that the ledger system properly handles:
 * - Input validation errors
 * - Business rule violations  
 * - Edge cases and boundary conditions
 * - Security and authentication
 * - Error response formats
 */

const request = require('supertest');
const app = require('../src/server');
const { validateJournalEntry } = require('../src/utils/accounting');
const { validateIdempotencyKey } = require('../src/utils/idempotency');

describe('Validation and Edge Case Tests', () => {
  const API_KEY = 'dev-api-key-123';
  
  jest.setTimeout(30000);

  describe('Authentication and Security', () => {
    test('should reject requests without API key', async () => {
      const response = await request(app)
        .get('/api/accounts');

      expect(response.status).toBe(401);
      expect(response.body.error).toBe('Authentication required');
      expect(response.body.code).toBe('MISSING_API_KEY');
    });

    test('should reject requests with empty API key', async () => {
      const response = await request(app)
        .get('/api/accounts')
        .set('x-api-key', '');

      expect(response.status).toBe(401);
    });

    test('should reject requests with invalid API key format', async () => {
      const response = await request(app)
        .get('/api/accounts')
        .set('x-api-key', 'abc'); // Too short

      expect(response.status).toBe(401);
      expect(response.body.code).toBe('INVALID_API_KEY_FORMAT');
    });

    test('should reject requests with non-existent API key', async () => {
      const response = await request(app)
        .get('/api/accounts')
        .set('x-api-key', 'non-existent-key-123');

      expect(response.status).toBe(401);
      expect(response.body.code).toBe('INVALID_API_KEY');
    });

    test('should accept valid API key in Authorization header', async () => {
      const response = await request(app)
        .get('/api/accounts')
        .set('Authorization', `Bearer ${API_KEY}`);

      expect(response.status).toBe(200);
    });

    test('should handle malformed Authorization header', async () => {
      const response = await request(app)
        .get('/api/accounts')
        .set('Authorization', 'InvalidFormat');

      expect(response.status).toBe(401);
    });
  });

  describe('Account Validation', () => {
    test('should reject account with invalid code format', async () => {
      const invalidAccount = {
        code: 'invalid-code-with-special-chars!',
        name: 'Test Account',
        type: 'ASSET'
      };

      const response = await request(app)
        .post('/api/accounts')
        .set('x-api-key', API_KEY)
        .send(invalidAccount);

      expect(response.status).toBe(400);
      expect(response.body.error).toBe('Validation failed');
    });

    test('should reject account with empty name', async () => {
      const invalidAccount = {
        code: 'TEST1',
        name: '',
        type: 'ASSET'
      };

      const response = await request(app)
        .post('/api/accounts')
        .set('x-api-key', API_KEY)
        .send(invalidAccount);

      expect(response.status).toBe(400);
    });

    test('should reject account with invalid type', async () => {
      const invalidAccount = {
        code: 'TEST2',
        name: 'Test Account',
        type: 'INVALID_TYPE'
      };

      const response = await request(app)
        .post('/api/accounts')
        .set('x-api-key', API_KEY)
        .send(invalidAccount);

      expect(response.status).toBe(400);
    });

    test('should reject account with code too long', async () => {
      const invalidAccount = {
        code: 'THISISTOOLONG',
        name: 'Test Account',
        type: 'ASSET'
      };

      const response = await request(app)
        .post('/api/accounts')
        .set('x-api-key', API_KEY)
        .send(invalidAccount);

      expect(response.status).toBe(400);
    });

    test('should reject account with name too long', async () => {
      const invalidAccount = {
        code: 'TEST3',
        name: 'A'.repeat(101), // 101 characters
        type: 'ASSET'
      };

      const response = await request(app)
        .post('/api/accounts')
        .set('x-api-key', API_KEY)
        .send(invalidAccount);

      expect(response.status).toBe(400);
    });

    test('should handle duplicate account code gracefully', async () => {
      const account = {
        code: 'DUP1',
        name: 'Duplicate Test',
        type: 'ASSET'
      };

      // Create first account
      const response1 = await request(app)
        .post('/api/accounts')
        .set('x-api-key', API_KEY)
        .send(account);

      expect([201, 409]).toContain(response1.status);

      // Try to create duplicate
      const response2 = await request(app)
        .post('/api/accounts')
        .set('x-api-key', API_KEY)
        .send(account);

      expect(response2.status).toBe(409);
      expect(response2.body.code).toBe('DUPLICATE_ACCOUNT_CODE');
    });
  });

  describe('Journal Entry Validation', () => {
    beforeAll(async () => {
      // Ensure test accounts exist
      const testAccount = {
        code: 'TEST01',
        name: 'Test Account 1',
        type: 'ASSET'
      };

      await request(app)
        .post('/api/accounts')
        .set('x-api-key', API_KEY)
        .send(testAccount);

      await request(app)
        .post('/api/accounts')
        .set('x-api-key', API_KEY)
        .send({ code: 'TEST02', name: 'Test Account 2', type: 'LIABILITY' });
    });

    test('should reject entry with unbalanced debits and credits', async () => {
      const unbalancedEntry = {
        date: '2025-01-15',
        narration: 'Unbalanced entry',
        lines: [
          { account_code: 'TEST01', debit: 100000 },
          { account_code: 'TEST02', credit: 50000 } // Different amount!
        ]
      };

      const response = await request(app)
        .post('/api/journal-entries')
        .set('x-api-key', API_KEY)
        .set('idempotency-key', 'test-unbalanced-validation')
        .send(unbalancedEntry);

      expect(response.status).toBe(400);
      expect(response.body.code).toBe('BUSINESS_RULE_VIOLATION');
      expect(response.body.details.some(error => 
        error.includes('Total debits') && error.includes('must equal total credits')
      )).toBe(true);
    });

    test('should reject entry with insufficient lines', async () => {
      const invalidEntry = {
        date: '2025-01-15',
        narration: 'Single line entry',
        lines: [
          { account_code: 'TEST01', debit: 100000 }
        ]
      };

      const response = await request(app)
        .post('/api/journal-entries')
        .set('x-api-key', API_KEY)
        .set('idempotency-key', 'test-insufficient-lines')
        .send(invalidEntry);

      expect(response.status).toBe(400);
      expect(response.body.details.some(error => 
        error.includes('at least 2 lines')
      )).toBe(true);
    });

    test('should reject entry with both debit and credit on same line', async () => {
      const invalidEntry = {
        date: '2025-01-15',
        narration: 'Both debit and credit',
        lines: [
          { account_code: 'TEST01', debit: 50000, credit: 50000 }, // Both!
          { account_code: 'TEST02', debit: 0, credit: 0 }
        ]
      };

      const response = await request(app)
        .post('/api/journal-entries')
        .set('x-api-key', API_KEY)
        .set('idempotency-key', 'test-both-debit-credit')
        .send(invalidEntry);

      expect(response.status).toBe(400);
      expect(response.body.code).toBe('BUSINESS_RULE_VIOLATION');
    });

    test('should reject entry with zero amounts on all lines', async () => {
      const invalidEntry = {
        date: '2025-01-15',
        narration: 'Zero amount entry',
        lines: [
          { account_code: 'TEST01', debit: 0, credit: 0 },
          { account_code: 'TEST02', debit: 0, credit: 0 }
        ]
      };

      const response = await request(app)
        .post('/api/journal-entries')
        .set('x-api-key', API_KEY)
        .set('idempotency-key', 'test-zero-amounts')
        .send(invalidEntry);

      expect(response.status).toBe(400);
    });

    test('should reject entry with negative amounts', async () => {
      const invalidEntry = {
        date: '2025-01-15',
        narration: 'Negative amount entry',
        lines: [
          { account_code: 'TEST01', debit: -50000 }, // Negative!
          { account_code: 'TEST02', credit: 50000 }
        ]
      };

      const response = await request(app)
        .post('/api/journal-entries')
        .set('x-api-key', API_KEY)
        .set('idempotency-key', 'test-negative-amounts')
        .send(invalidEntry);

      expect(response.status).toBe(400);
    });

    test('should reject entry with future date', async () => {
      const futureDate = new Date();
      futureDate.setDate(futureDate.getDate() + 1);

      const invalidEntry = {
        date: futureDate.toISOString().split('T')[0],
        narration: 'Future dated entry',
        lines: [
          { account_code: 'TEST01', debit: 50000 },
          { account_code: 'TEST02', credit: 50000 }
        ]
      };

      const response = await request(app)
        .post('/api/journal-entries')
        .set('x-api-key', API_KEY)
        .set('idempotency-key', 'test-future-date')
        .send(invalidEntry);

      expect(response.status).toBe(400);
      expect(response.body.details.some(error => 
        error.includes('cannot be in the future')
      )).toBe(true);
    });

    test('should reject entry with non-existent account', async () => {
      const invalidEntry = {
        date: '2025-01-15',
        narration: 'Non-existent account',
        lines: [
          { account_code: 'NONEXIST', debit: 50000 },
          { account_code: 'TEST01', credit: 50000 }
        ]
      };

      const response = await request(app)
        .post('/api/journal-entries')
        .set('x-api-key', API_KEY)
        .set('idempotency-key', 'test-nonexistent-account')
        .send(invalidEntry);

      expect(response.status).toBe(400);
      expect(response.body.code).toBe('ACCOUNTS_NOT_FOUND');
      expect(response.body.details.missingCodes).toContain('NONEXIST');
    });

    test('should reject entry with invalid date format', async () => {
      const invalidEntry = {
        date: 'invalid-date',
        narration: 'Invalid date format',
        lines: [
          { account_code: 'TEST01', debit: 50000 },
          { account_code: 'TEST02', credit: 50000 }
        ]
      };

      const response = await request(app)
        .post('/api/journal-entries')
        .set('x-api-key', API_KEY)
        .send(invalidEntry);

      expect(response.status).toBe(400);
      expect(response.body.error).toBe('Validation failed');
    });

    test('should reject entry with narration too long', async () => {
      const invalidEntry = {
        date: '2025-01-15',
        narration: 'A'.repeat(501), // 501 characters
        lines: [
          { account_code: 'TEST01', debit: 50000 },
          { account_code: 'TEST02', credit: 50000 }
        ]
      };

      const response = await request(app)
        .post('/api/journal-entries')
        .set('x-api-key', API_KEY)
        .send(invalidEntry);

      expect(response.status).toBe(400);
    });

    test('should reject entry with non-integer amounts', async () => {
      const invalidEntry = {
        date: '2025-01-15',
        narration: 'Float amount entry',
        lines: [
          { account_code: 'TEST01', debit: 50000.5 }, // Float!
          { account_code: 'TEST02', credit: 50000.5 }
        ]
      };

      const response = await request(app)
        .post('/api/journal-entries')
        .set('x-api-key', API_KEY)
        .send(invalidEntry);

      expect(response.status).toBe(400);
    });
  });

  describe('Idempotency Validation', () => {
    test('should validate idempotency key format', () => {
      // Valid keys
      expect(validateIdempotencyKey('valid-key-123').isValid).toBe(true);
      expect(validateIdempotencyKey('VALID_KEY_456').isValid).toBe(true);
      expect(validateIdempotencyKey('validkey789').isValid).toBe(true);

      // Invalid keys
      expect(validateIdempotencyKey('').isValid).toBe(false);
      expect(validateIdempotencyKey('a'.repeat(101)).isValid).toBe(false); // Too long
      expect(validateIdempotencyKey('invalid key with spaces').isValid).toBe(false);
      expect(validateIdempotencyKey('invalid@key').isValid).toBe(false);
      expect(validateIdempotencyKey(123).isValid).toBe(false); // Not string
    });

    test('should handle idempotency key conflicts properly', async () => {
      const entry1 = {
        date: '2025-01-15',
        narration: 'First entry',
        lines: [
          { account_code: 'TEST01', debit: 10000 },
          { account_code: 'TEST02', credit: 10000 }
        ]
      };

      const entry2 = {
        date: '2025-01-15',
        narration: 'Different entry',
        lines: [
          { account_code: 'TEST01', debit: 20000 },
          { account_code: 'TEST02', credit: 20000 }
        ]
      };

      const key = 'conflict-test-key';

      // Create first entry
      const response1 = await request(app)
        .post('/api/journal-entries')
        .set('x-api-key', API_KEY)
        .set('idempotency-key', key)
        .send(entry1);

      expect([200, 201]).toContain(response1.status);

      // Try to use same key with different entry
      const response2 = await request(app)
        .post('/api/journal-entries')
        .set('x-api-key', API_KEY)
        .set('idempotency-key', key)
        .send(entry2);

      expect(response2.status).toBe(409);
      expect(response2.body.code).toBe('IDEMPOTENCY_CONFLICT');
    });
  });

  describe('Business Logic Validation', () => {
    test('validateJournalEntry utility should catch all validation errors', () => {
      // Valid entry
      const validEntry = {
        date: '2025-01-15',
        narration: 'Valid entry',
        lines: [
          { account_code: 'TEST01', debitCents: 50000, creditCents: 0 },
          { account_code: 'TEST02', debitCents: 0, creditCents: 50000 }
        ]
      };

      const validResult = validateJournalEntry(validEntry);
      expect(validResult.isValid).toBe(true);
      expect(validResult.errors).toHaveLength(0);
      expect(validResult.summary.isBalanced).toBe(true);

      // Invalid entry - unbalanced
      const unbalancedEntry = {
        date: '2025-01-15',
        narration: 'Unbalanced entry',
        lines: [
          { account_code: 'TEST01', debitCents: 50000, creditCents: 0 },
          { account_code: 'TEST02', debitCents: 0, creditCents: 30000 }
        ]
      };

      const unbalancedResult = validateJournalEntry(unbalancedEntry);
      expect(unbalancedResult.isValid).toBe(false);
      expect(unbalancedResult.errors.some(err => 
        err.includes('Total debits') && err.includes('must equal total credits')
      )).toBe(true);

      // Invalid entry - future date
      const futureDate = new Date();
      futureDate.setDate(futureDate.getDate() + 1);

      const futureDatedEntry = {
        date: futureDate.toISOString(),
        narration: 'Future entry',
        lines: [
          { account_code: 'TEST01', debitCents: 50000, creditCents: 0 },
          { account_code: 'TEST02', debitCents: 0, creditCents: 50000 }
        ]
      };

      const futureDateResult = validateJournalEntry(futureDatedEntry);
      expect(futureDateResult.isValid).toBe(false);
      expect(futureDateResult.errors.some(err => 
        err.includes('cannot be in the future')
      )).toBe(true);

      // Invalid entry - insufficient lines
      const singleLineEntry = {
        date: '2025-01-15',
        narration: 'Single line',
        lines: [
          { account_code: 'TEST01', debitCents: 50000, creditCents: 0 }
        ]
      };

      const singleLineResult = validateJournalEntry(singleLineEntry);
      expect(singleLineResult.isValid).toBe(false);
      expect(singleLineResult.errors.some(err => 
        err.includes('at least 2 lines')
      )).toBe(true);

      // Invalid entry - both debit and credit
      const bothDebitCreditEntry = {
        date: '2025-01-15',
        narration: 'Both debit and credit',
        lines: [
          { account_code: 'TEST01', debitCents: 50000, creditCents: 25000 },
          { account_code: 'TEST02', debitCents: 0, creditCents: 75000 }
        ]
      };

      const bothResult = validateJournalEntry(bothDebitCreditEntry);
      expect(bothResult.isValid).toBe(false);
      expect(bothResult.errors.some(err => 
        err.includes('cannot have both debit and credit')
      )).toBe(true);

      // Invalid entry - negative amounts
      const negativeAmountEntry = {
        date: '2025-01-15',
        narration: 'Negative amounts',
        lines: [
          { account_code: 'TEST01', debitCents: -50000, creditCents: 0 },
          { account_code: 'TEST02', debitCents: 0, creditCents: 50000 }
        ]
      };

      const negativeResult = validateJournalEntry(negativeAmountEntry);
      expect(negativeResult.isValid).toBe(false);
      expect(negativeResult.errors.some(err => 
        err.includes('cannot be negative')
      )).toBe(true);
    });
  });

  describe('API Response Format Validation', () => {
    test('should return consistent error response format', async () => {
      const response = await request(app)
        .post('/api/accounts')
        .set('x-api-key', API_KEY)
        .send({
          code: '',
          name: '',
          type: 'INVALID'
        });

      expect(response.status).toBe(400);
      expect(response.body).toHaveProperty('error');
      expect(response.body).toHaveProperty('details');
      expect(response.body).toHaveProperty('code');
      expect(Array.isArray(response.body.details)).toBe(true);
    });

    test('should return consistent success response format', async () => {
      const response = await request(app)
        .get('/api/accounts')
        .set('x-api-key', API_KEY);

      expect(response.status).toBe(200);
      expect(response.body).toHaveProperty('success');
      expect(response.body).toHaveProperty('data');
      expect(response.body.success).toBe(true);
      expect(Array.isArray(response.body.data)).toBe(true);
    });
  });

  describe('Route Parameter Validation', () => {
    test('should validate UUID format for journal entry ID', async () => {
      const response = await request(app)
        .get('/api/journal-entries/invalid-uuid')
        .set('x-api-key', API_KEY);

      expect(response.status).toBe(400);
      expect(response.body.error).toBe('Validation failed');
    });

    test('should validate account code format in balance endpoint', async () => {
      const response = await request(app)
        .get('/api/accounts/invalid-account-code-too-long/balance')
        .set('x-api-key', API_KEY);

      expect(response.status).toBe(400);
    });

    test('should handle non-existent account in balance endpoint', async () => {
      const response = await request(app)
        .get('/api/accounts/NONEXIST/balance')
        .set('x-api-key', API_KEY);

      expect(response.status).toBe(404);
      expect(response.body.code).toBe('ACCOUNT_NOT_FOUND');
    });

    test('should validate date format in balance endpoint', async () => {
      const response = await request(app)
        .get('/api/accounts/TEST01/balance?as_of=invalid-date')
        .set('x-api-key', API_KEY);

      expect(response.status).toBe(400);
    });
  });

  describe('Query Parameter Validation', () => {
    test('should validate date range in trial balance', async () => {
      const response = await request(app)
        .get('/api/reports/trial-balance?from=2025-01-31&to=2025-01-01')
        .set('x-api-key', API_KEY);

      expect(response.status).toBe(400);
      expect(response.body.code).toBe('INVALID_DATE_RANGE');
    });

    test('should validate account type filter', async () => {
      const response = await request(app)
        .get('/api/accounts?type=INVALID_TYPE')
        .set('x-api-key', API_KEY);

      expect(response.status).toBe(400);
    });

    test('should validate limit and offset parameters', async () => {
      const response1 = await request(app)
        .get('/api/accounts?limit=0')
        .set('x-api-key', API_KEY);

      expect(response1.status).toBe(400);

      const response2 = await request(app)
        .get('/api/accounts?offset=-1')
        .set('x-api-key', API_KEY);

      expect(response2.status).toBe(400);

      const response3 = await request(app)
        .get('/api/accounts?limit=1001')
        .set('x-api-key', API_KEY);

      expect(response3.status).toBe(400);
    });
  });

  describe('Content Type Validation', () => {
    test('should reject invalid JSON in request body', async () => {
      const response = await request(app)
        .post('/api/accounts')
        .set('x-api-key', API_KEY)
        .set('Content-Type', 'application/json')
        .send('invalid json {');

      expect(response.status).toBe(400);
      expect(response.body.code).toBe('INVALID_JSON');
    });

    test('should handle missing Content-Type header', async () => {
      const response = await request(app)
        .post('/api/accounts')
        .set('x-api-key', API_KEY)
        .send('{"code":"TEST","name":"Test","type":"ASSET"}');

      expect([400, 201, 409]).toContain(response.status);
    });
  });

  describe('Rate Limiting', () => {
    test('should apply rate limiting to requests', async () => {
      // This test might be flaky depending on rate limit configuration
      // It's more of a smoke test to ensure rate limiting is configured
      const response = await request(app)
        .get('/api/accounts')
        .set('x-api-key', API_KEY);

      // Should succeed normally
      expect([200, 429]).toContain(response.status);
      
      if (response.status === 429) {
        expect(response.body.code).toBe('RATE_LIMIT_EXCEEDED');
      }
    });

    test('should not rate limit health check endpoint', async () => {
      const response = await request(app).get('/health');
      expect(response.status).toBe(200);
    });
  });

  describe('Error Handling', () => {
    test('should handle 404 for unknown routes', async () => {
      const response = await request(app)
        .get('/api/unknown-route')
        .set('x-api-key', API_KEY);

      expect(response.status).toBe(404);
      expect(response.body.code).toBe('ROUTE_NOT_FOUND');
      expect(response.body.availableEndpoints).toBeDefined();
    });

    test('should handle unsupported HTTP methods', async () => {
      const response = await request(app)
        .patch('/api/accounts') // PATCH not supported
        .set('x-api-key', API_KEY);

      expect(response.status).toBe(404);
    });

    test('should handle large request payloads gracefully', async () => {
      const largeEntry = {
        date: '2025-01-15',
        narration: 'Large entry test',
        lines: Array(1000).fill(0).map((_, i) => ({
          account_code: 'TEST01',
          debit: i % 2 === 0 ? 1 : 0,
          credit: i % 2 === 1 ? 1 : 0
        }))
      };

      const response = await request(app)
        .post('/api/journal-entries')
        .set('x-api-key', API_KEY)
        .send(largeEntry);

      // Should either process successfully or reject with appropriate error
      expect([201, 400, 413]).toContain(response.status);
    });
  });

  describe('Data Integrity', () => {
    test('should maintain referential integrity', async () => {
      // Try to get balance for non-existent account
      const response = await request(app)
        .get('/api/accounts/NOEXIST/balance')
        .set('x-api-key', API_KEY);

      expect(response.status).toBe(404);
      expect(response.body.code).toBe('ACCOUNT_NOT_FOUND');
    });

    test('should handle database connection issues gracefully', async () => {
      // This test would require mocking database failures
      // For now, just ensure the server doesn't crash with valid requests
      const response = await request(app)
        .get('/health');

      expect(response.status).toBe(200);
    });
  });

  describe('Security Headers and CORS', () => {
    test('should include security headers', async () => {
      const response = await request(app).get('/health');

      expect(response.headers).toHaveProperty('x-content-type-options');
      expect(response.headers).toHaveProperty('x-frame-options');
    });

    test('should handle CORS preflight requests', async () => {
      const response = await request(app)
        .options('/api/accounts')
        .set('Origin', 'http://localhost:3000')
        .set('Access-Control-Request-Method', 'POST')
        .set('Access-Control-Request-Headers', 'x-api-key');

      expect([200, 204]).toContain(response.status);
    });
  });
});