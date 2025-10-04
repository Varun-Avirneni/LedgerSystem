/**
 * Idempotency Utilities for Preventing Duplicate Transactions
 * 
 * This module handles idempotency keys to ensure that duplicate API requests
 * don't result in duplicate journal entries. This is crucial for financial
 * systems where accidental duplicate transactions can cause serious issues.
 * 
 * How it works:
 * 1. Client sends Idempotency-Key header with unique identifier
 * 2. We hash the request body and store it with the key
 * 3. If same key is used again with same body, return cached result
 * 4. If same key is used with different body, reject as error
 * 5. Keys expire after 24 hours to allow reuse for new transactions
 */

const crypto = require('crypto');
const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();

/**
 * Generates a SHA256 hash of the request body for comparison
 * @param {Object} requestBody - The request body to hash
 * @returns {string} SHA256 hash in hexadecimal format
 */
function generateRequestHash(requestBody) {
  // Sort the object keys to ensure consistent hashing
  const sortedBody = sortObjectKeys(requestBody);
  const bodyString = JSON.stringify(sortedBody);
  
  return crypto
    .createHash('sha256')
    .update(bodyString, 'utf8')
    .digest('hex');
}

/**
 * Recursively sorts object keys for consistent JSON stringification
 * @param {any} obj - Object to sort (can be nested)
 * @returns {any} Object with sorted keys
 */
function sortObjectKeys(obj) {
  if (obj === null || typeof obj !== 'object') {
    return obj;
  }
  
  if (Array.isArray(obj)) {
    return obj.map(sortObjectKeys);
  }
  
  const sortedObj = {};
  Object.keys(obj)
    .sort()
    .forEach(key => {
      sortedObj[key] = sortObjectKeys(obj[key]);
    });
  
  return sortedObj;
}

/**
 * Checks if an idempotency key has been used before
 * @param {string} idempotencyKey - The idempotency key from request header
 * @param {Object} requestBody - The current request body
 * @returns {Promise<Object|null>} Returns existing journal entry if found, null if new request
 * @throws {Error} If key exists but with different request body
 */
async function checkIdempotency(idempotencyKey, requestBody) {
  // If no idempotency key provided, this is a new request
  if (!idempotencyKey || typeof idempotencyKey !== 'string') {
    return null;
  }

  // Clean up expired keys before checking (optional optimization)
  await cleanupExpiredKeys().catch(err => {
    console.warn('Failed to cleanup expired idempotency keys:', err.message);
  });

  try {
    // Look for existing idempotency key
    const existingKey = await prisma.idempotencyKey.findUnique({
      where: { key: idempotencyKey }
    });

    if (!existingKey) {
      // Key doesn't exist, this is a new request
      return null;
    }

    // Check if key has expired
    if (existingKey.expiresAt && new Date() > existingKey.expiresAt) {
      // Key has expired, delete it and treat as new request
      await prisma.idempotencyKey.delete({
        where: { key: idempotencyKey }
      }).catch(err => {
        console.warn('Failed to delete expired idempotency key:', err.message);
      });
      return null;
    }

    // Key exists and hasn't expired, check if request body matches
    const currentRequestHash = generateRequestHash(requestBody);
    
    if (existingKey.requestHash !== currentRequestHash) {
      // Same key used with different request body - this is an error
      throw new Error(
        `Idempotency key '${idempotencyKey}' was already used with a different request body. ` +
        'Either use a new idempotency key for this request, or ensure the request body exactly matches the original request.'
      );
    }

    // Key exists with matching request body
    if (existingKey.entryId) {
      // Return the existing journal entry
      const existingEntry = await prisma.journalEntry.findUnique({
        where: { id: existingKey.entryId },
        include: {
          lines: {
            include: {
              account: {
                select: { code: true, name: true, type: true }
              }
            },
            orderBy: { lineIndex: 'asc' }
          }
        }
      });

      if (existingEntry) {
        return existingEntry;
      } else {
        // Entry was deleted somehow, clean up the idempotency key
        await prisma.idempotencyKey.delete({
          where: { key: idempotencyKey }
        }).catch(err => {
          console.warn('Failed to delete orphaned idempotency key:', err.message);
        });
        return null;
      }
    }

    // Key exists but no entry created yet (shouldn't happen in normal flow)
    console.warn(`Idempotency key '${idempotencyKey}' exists but has no associated journal entry`);
    return null;

  } catch (error) {
    // If it's our custom idempotency error, re-throw it
    if (error.message.includes('already used with a different request body')) {
      throw error;
    }
    
    // For other database errors, log and treat as new request
    console.error('Error checking idempotency:', error);
    throw new Error('Failed to check idempotency. Please try again.');
  }
}

/**
 * Saves an idempotency key mapping after successful journal entry creation
 * @param {string} idempotencyKey - The idempotency key from request
 * @param {Object} requestBody - The request body that was processed
 * @param {string} journalEntryId - The ID of the created journal entry
 * @param {Object} [response] - Optional cached response for future duplicate requests
 * @returns {Promise<void>}
 */
async function saveIdempotencyKey(idempotencyKey, requestBody, journalEntryId, response = null) {
  if (!idempotencyKey || typeof idempotencyKey !== 'string') {
    // No idempotency key provided, nothing to save
    return;
  }

  if (!journalEntryId) {
    throw new Error('Journal entry ID is required to save idempotency key');
  }

  try {
    const requestHash = generateRequestHash(requestBody);
    const expiresAt = new Date();
    expiresAt.setHours(expiresAt.getHours() + (process.env.IDEMPOTENCY_KEY_EXPIRY_HOURS || 24));

    await prisma.idempotencyKey.upsert({
      where: { key: idempotencyKey },
      update: {
        entryId: journalEntryId,
        response: response ? JSON.stringify(response) : null
      },
      create: {
        key: idempotencyKey,
        requestHash,
        entryId: journalEntryId,
        response: response ? JSON.stringify(response) : null,
        expiresAt
      }
    });

    console.log(`Saved idempotency key: ${idempotencyKey} -> ${journalEntryId}`);

  } catch (error) {
    // Don't fail the main request if we can't save the idempotency key
    console.error('Failed to save idempotency key:', error);
    throw new Error('Failed to save idempotency key. Transaction was created but may not be protected against duplicates.');
  }
}

/**
 * Validates that an idempotency key format is acceptable
 * @param {string} idempotencyKey - The key to validate
 * @returns {Object} Validation result with isValid boolean and error message
 */
function validateIdempotencyKey(idempotencyKey) {
  if (!idempotencyKey) {
    return { isValid: true }; // Optional, so valid if not provided
  }

  if (typeof idempotencyKey !== 'string') {
    return {
      isValid: false,
      error: 'Idempotency key must be a string'
    };
  }

  if (idempotencyKey.length > 100) {
    return {
      isValid: false,
      error: 'Idempotency key cannot exceed 100 characters'
    };
  }

  if (idempotencyKey.length < 1) {
    return {
      isValid: false,
      error: 'Idempotency key cannot be empty'
    };
  }

  // Check for valid characters (alphanumeric, hyphens, underscores)
  const validKeyPattern = /^[a-zA-Z0-9\-_]+$/;
  if (!validKeyPattern.test(idempotencyKey)) {
    return {
      isValid: false,
      error: 'Idempotency key can only contain letters, numbers, hyphens, and underscores'
    };
  }

  return { isValid: true };
}

/**
 * Cleans up expired idempotency keys from the database
 * @param {number} [batchSize=100] - Number of keys to delete in one batch
 * @returns {Promise<number>} Number of keys deleted
 */
async function cleanupExpiredKeys(batchSize = 100) {
  try {
    const result = await prisma.idempotencyKey.deleteMany({
      where: {
        expiresAt: {
          lt: new Date()
        }
      }
    });

    if (result.count > 0) {
      console.log(`Cleaned up ${result.count} expired idempotency keys`);
    }

    return result.count;

  } catch (error) {
    console.error('Error cleaning up expired idempotency keys:', error);
    throw error;
  }
}

/**
 * Gets statistics about idempotency key usage
 * @returns {Promise<Object>} Statistics object
 */
async function getIdempotencyStats() {
  try {
    const now = new Date();
    
    const [total, expired, withEntries] = await Promise.all([
      prisma.idempotencyKey.count(),
      prisma.idempotencyKey.count({
        where: { expiresAt: { lt: now } }
      }),
      prisma.idempotencyKey.count({
        where: { entryId: { not: null } }
      })
    ]);

    return {
      total,
      active: total - expired,
      expired,
      withEntries,
      withoutEntries: total - withEntries
    };

  } catch (error) {
    console.error('Error getting idempotency stats:', error);
    throw error;
  }
}

module.exports = {
  checkIdempotency,
  saveIdempotencyKey,
  validateIdempotencyKey,
  generateRequestHash,
  cleanupExpiredKeys,
  getIdempotencyStats
};