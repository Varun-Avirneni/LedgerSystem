/**
 * Authentication Middleware for API Key Validation
 * 
 * This middleware validates API keys for all protected routes.
 * It supports both x-api-key header and Authorization Bearer token formats.
 * 
 * Security features:
 * - Rate limiting per API key
 * - Key expiration checking  
 * - Usage tracking and logging
 * - Active key validation
 */

const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();

// Cache for API keys to reduce database hits (simple in-memory cache)
const keyCache = new Map();
const CACHE_TTL = 5 * 60 * 1000; // 5 minutes
const MAX_CACHE_SIZE = 1000;

/**
 * Main authentication middleware function
 * @param {Object} req - Express request object
 * @param {Object} res - Express response object  
 * @param {Function} next - Express next middleware function
 */
async function authenticateApiKey(req, res, next) {
  try {
    // Extract API key from headers
    const apiKey = extractApiKey(req);
    
    if (!apiKey) {
      return res.status(401).json({
        error: 'Authentication required',
        message: 'API key must be provided via x-api-key header or Authorization Bearer token',
        code: 'MISSING_API_KEY'
      });
    }

    // Validate API key format
    const keyValidation = validateApiKeyFormat(apiKey);
    if (!keyValidation.isValid) {
      return res.status(401).json({
        error: 'Invalid API key format',
        message: keyValidation.error,
        code: 'INVALID_API_KEY_FORMAT'
      });
    }

    // Check if key exists and is valid
    const keyInfo = await validateApiKey(apiKey);
    
    if (!keyInfo.isValid) {
      // Log failed authentication attempt
      console.warn(`Authentication failed for key: ${apiKey.substring(0, 8)}...`, {
        ip: req.ip,
        userAgent: req.get('User-Agent'),
        path: req.path,
        reason: keyInfo.reason
      });

      return res.status(401).json({
        error: 'Authentication failed',
        message: keyInfo.message,
        code: keyInfo.code
      });
    }

    // Check rate limits if configured
    const rateLimitCheck = await checkRateLimit(keyInfo.keyData, req);
    if (!rateLimitCheck.allowed) {
      return res.status(429).json({
        error: 'Rate limit exceeded',
        message: `API key has exceeded the rate limit of ${rateLimitCheck.limit} requests per day`,
        code: 'RATE_LIMIT_EXCEEDED',
        retryAfter: rateLimitCheck.retryAfter
      });
    }

    // Update key usage statistics
    await updateKeyUsage(apiKey, req).catch(err => {
      console.warn('Failed to update key usage:', err.message);
    });

    // Attach key info to request for use in other middleware/routes
    req.apiKey = {
      key: apiKey,
      name: keyInfo.keyData.name,
      id: keyInfo.keyData.key,
      requestCount: keyInfo.keyData.requestCount
    };

    // Log successful authentication (debug level)
    if (process.env.NODE_ENV === 'development') {
      console.log(`API key authenticated: ${keyInfo.keyData.name || 'Unnamed'} (${apiKey.substring(0, 8)}...)`);
    }

    next();

  } catch (error) {
    console.error('Authentication middleware error:', error);
    
    return res.status(500).json({
      error: 'Authentication error',
      message: 'An error occurred while validating your API key. Please try again.',
      code: 'AUTH_ERROR'
    });
  }
}

/**
 * Extracts API key from request headers
 * @param {Object} req - Express request object
 * @returns {string|null} API key or null if not found
 */
function extractApiKey(req) {
  // Try x-api-key header first (preferred method)
  let apiKey = req.headers['x-api-key'];
  
  if (apiKey) {
    return apiKey.trim();
  }

  // Try Authorization Bearer token as fallback
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authHeader.substring(7).trim();
  }

  // Try alternative header names (case insensitive)
  apiKey = req.headers['api-key'] || req.headers['apikey'];
  if (apiKey) {
    return apiKey.trim();
  }

  return null;
}

/**
 * Validates API key format before database lookup
 * @param {string} apiKey - The API key to validate
 * @returns {Object} Validation result
 */
function validateApiKeyFormat(apiKey) {
  if (!apiKey || typeof apiKey !== 'string') {
    return {
      isValid: false,
      error: 'API key must be a non-empty string'
    };
  }

  if (apiKey.length < 10) {
    return {
      isValid: false,
      error: 'API key is too short (minimum 10 characters)'
    };
  }

  if (apiKey.length > 100) {
    return {
      isValid: false,
      error: 'API key is too long (maximum 100 characters)'
    };
  }

  // Check for valid characters (alphanumeric, hyphens, underscores)
  const validPattern = /^[a-zA-Z0-9\-_]+$/;
  if (!validPattern.test(apiKey)) {
    return {
      isValid: false,
      error: 'API key contains invalid characters (only letters, numbers, hyphens, and underscores allowed)'
    };
  }

  return { isValid: true };
}

/**
 * Validates API key against database with caching
 * @param {string} apiKey - The API key to validate
 * @returns {Promise<Object>} Validation result with key data
 */
async function validateApiKey(apiKey) {
  try {
    // Check cache first
    const cached = keyCache.get(apiKey);
    if (cached && (Date.now() - cached.timestamp) < CACHE_TTL) {
      return {
        isValid: true,
        keyData: cached.data
      };
    }

    // Look up key in database
    const keyData = await prisma.apiKey.findUnique({
      where: { key: apiKey }
    });

    if (!keyData) {
      return {
        isValid: false,
        message: 'Invalid API key',
        code: 'INVALID_API_KEY',
        reason: 'Key not found in database'
      };
    }

    // Check if key is active
    if (!keyData.isActive) {
      return {
        isValid: false,
        message: 'API key has been deactivated',
        code: 'DEACTIVATED_API_KEY',
        reason: 'Key is marked as inactive'
      };
    }

    // Check if key has expired
    if (keyData.expiresAt && new Date() > keyData.expiresAt) {
      return {
        isValid: false,
        message: 'API key has expired',
        code: 'EXPIRED_API_KEY',
        reason: 'Key expiration date has passed'
      };
    }

    // Cache the valid key (with size limit)
    if (keyCache.size >= MAX_CACHE_SIZE) {
      // Simple cache eviction - remove oldest entry
      const oldestKey = keyCache.keys().next().value;
      keyCache.delete(oldestKey);
    }

    keyCache.set(apiKey, {
      data: keyData,
      timestamp: Date.now()
    });

    return {
      isValid: true,
      keyData
    };

  } catch (error) {
    console.error('Database error validating API key:', error);
    return {
      isValid: false,
      message: 'Error validating API key',
      code: 'VALIDATION_ERROR',
      reason: 'Database error'
    };
  }
}

/**
 * Checks rate limiting for an API key
 * @param {Object} keyData - API key data from database
 * @param {Object} req - Express request object
 * @returns {Promise<Object>} Rate limit check result
 */
async function checkRateLimit(keyData, req) {
  try {
    // If no daily limit is set, allow the request
    if (!keyData.dailyLimit || keyData.dailyLimit <= 0) {
      return { allowed: true };
    }

    // Check current request count against daily limit
    if (keyData.requestCount >= keyData.dailyLimit) {
      // Calculate retry after (next day at midnight UTC)
      const tomorrow = new Date();
      tomorrow.setUTCHours(24, 0, 0, 0);
      const retryAfter = Math.ceil((tomorrow - Date.now()) / 1000);

      return {
        allowed: false,
        limit: keyData.dailyLimit,
        current: keyData.requestCount,
        retryAfter
      };
    }

    return {
      allowed: true,
      limit: keyData.dailyLimit,
      current: keyData.requestCount,
      remaining: keyData.dailyLimit - keyData.requestCount
    };

  } catch (error) {
    console.error('Error checking rate limit:', error);
    // On error, allow the request (fail open)
    return { allowed: true };
  }
}

/**
 * Updates API key usage statistics
 * @param {string} apiKey - The API key that was used
 * @param {Object} req - Express request object
 * @returns {Promise<void>}
 */
async function updateKeyUsage(apiKey, req) {
  try {
    await prisma.apiKey.update({
      where: { key: apiKey },
      data: {
        lastUsedAt: new Date(),
        requestCount: {
          increment: 1
        }
      }
    });

    // Invalidate cache entry so next request gets fresh data
    keyCache.delete(apiKey);

  } catch (error) {
    console.error('Error updating key usage:', error);
    // Don't throw error as this is not critical for the request
  }
}

/**
 * Middleware to reset daily request counts (should be called by a cron job)
 * @returns {Promise<number>} Number of keys reset
 */
async function resetDailyRequestCounts() {
  try {
    const result = await prisma.apiKey.updateMany({
      where: {
        requestCount: {
          gt: 0
        }
      },
      data: {
        requestCount: 0
      }
    });

    console.log(`Reset request counts for ${result.count} API keys`);
    
    // Clear cache to force fresh lookups
    keyCache.clear();

    return result.count;

  } catch (error) {
    console.error('Error resetting daily request counts:', error);
    throw error;
  }
}

/**
 * Gets API key usage statistics
 * @param {string} apiKey - Optional specific key to get stats for
 * @returns {Promise<Object>} Usage statistics
 */
async function getApiKeyStats(apiKey = null) {
  try {
    if (apiKey) {
      // Get stats for specific key
      const keyData = await prisma.apiKey.findUnique({
        where: { key: apiKey },
        select: {
          key: true,
          name: true,
          isActive: true,
          requestCount: true,
          dailyLimit: true,
          lastUsedAt: true,
          createdAt: true,
          expiresAt: true
        }
      });

      return keyData;
    }

    // Get overall stats
    const [total, active, expired, withLimits] = await Promise.all([
      prisma.apiKey.count(),
      prisma.apiKey.count({ where: { isActive: true } }),
      prisma.apiKey.count({
        where: {
          expiresAt: { lt: new Date() }
        }
      }),
      prisma.apiKey.count({
        where: {
          dailyLimit: { gt: 0 }
        }
      })
    ]);

    const totalRequests = await prisma.apiKey.aggregate({
      _sum: {
        requestCount: true
      }
    });

    return {
      total,
      active,
      inactive: total - active,
      expired,
      withLimits,
      totalRequests: totalRequests._sum.requestCount || 0,
      cacheSize: keyCache.size
    };

  } catch (error) {
    console.error('Error getting API key stats:', error);
    throw error;
  }
}

/**
 * Cleans up expired API keys from cache
 */
function cleanupKeyCache() {
  const now = Date.now();
  for (const [key, value] of keyCache.entries()) {
    if (now - value.timestamp > CACHE_TTL) {
      keyCache.delete(key);
    }
  }
}

// Set up cache cleanup interval (every 5 minutes)
setInterval(cleanupKeyCache, 5 * 60 * 1000);

module.exports = {
  authenticateApiKey,
  validateApiKey,
  resetDailyRequestCounts,
  getApiKeyStats,
  extractApiKey,
  validateApiKeyFormat
};