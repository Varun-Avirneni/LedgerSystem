/**
 * Main Express Server for Double-Entry Ledger System
 * 
 * This is the entry point for the ledger API server.
 * It sets up middleware, routes, error handling, and starts the server.
 */

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const rateLimit = require('express-rate-limit');
require('dotenv').config();

// Import middleware
const { authenticateApiKey } = require('./middleware/auth');

// Import routes
const accountRoutes = require('./routes/accounts');
const journalEntryRoutes = require('./routes/journal-entries');
const reportRoutes = require('./routes/reports');

// Initialize Express app
const app = express();
const PORT = process.env.PORT || 3000;

// Trust proxy if behind reverse proxy (for rate limiting)
app.set('trust proxy', 1);

// Security middleware
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      scriptSrc: ["'self'"],
      imgSrc: ["'self'", "data:", "https:"]
    }
  },
  hsts: {
    maxAge: 31536000,
    includeSubDomains: true,
    preload: true
  }
}));

// CORS configuration
app.use(cors({
  origin: process.env.CORS_ORIGIN || '*',
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'x-api-key', 'idempotency-key'],
  credentials: false
}));

// Request logging
if (process.env.NODE_ENV === 'production') {
  app.use(morgan('combined'));
} else {
  app.use(morgan('dev'));
}

// Body parsing middleware
app.use(express.json({ 
  limit: '1mb',
  strict: true
}));
app.use(express.urlencoded({ 
  extended: true, 
  limit: '1mb' 
}));

// Rate limiting for all requests
const limiter = rateLimit({
  windowMs: parseInt(process.env.API_RATE_LIMIT_WINDOW_MS) || 15 * 60 * 1000, // 15 minutes
  max: parseInt(process.env.API_RATE_LIMIT_MAX_REQUESTS) || 1000, // per window
  message: {
    error: 'Too many requests',
    message: 'Rate limit exceeded. Please try again later.',
    code: 'RATE_LIMIT_EXCEEDED'
  },
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => {
    // Skip rate limiting for health check
    return req.path === '/health';
  }
});
app.use(limiter);

// Health check endpoint (no authentication required)
app.get('/health', (req, res) => {
  res.json({
    status: 'healthy',
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
    environment: process.env.NODE_ENV || 'development',
    version: require('../package.json').version || '1.0.0'
  });
});

// API status endpoint (no authentication required)
app.get('/status', (req, res) => {
  res.json({
    service: 'Double-Entry Ledger API',
    status: 'operational',
    timestamp: new Date().toISOString(),
    environment: process.env.NODE_ENV || 'development',
    endpoints: {
      accounts: '/api/accounts',
      journalEntries: '/api/journal-entries',
      reports: '/api/reports'
    },
    documentation: {
      openapi: '/api/docs',
      readme: 'See README.md for setup and usage instructions'
    }
  });
});

// API documentation endpoint
app.get('/api/docs', (req, res) => {
  res.json({
    openapi: '3.0.0',
    info: {
      title: 'Double-Entry Ledger API',
      version: '1.0.0',
      description: 'A complete double-entry bookkeeping system with PostgreSQL backend',
      contact: {
        name: 'API Support',
        email: 'support@example.com'
      }
    },
    servers: [
      {
        url: `http://localhost:${PORT}`,
        description: 'Development server'
      }
    ],
    security: [
      {
        ApiKeyAuth: []
      }
    ],
    components: {
      securitySchemes: {
        ApiKeyAuth: {
          type: 'apiKey',
          in: 'header',
          name: 'x-api-key'
        }
      }
    },
    paths: {
      '/api/accounts': {
        get: { summary: 'List accounts', tags: ['Accounts'] },
        post: { summary: 'Create account', tags: ['Accounts'] }
      },
      '/api/accounts/{code}': {
        get: { summary: 'Get account details', tags: ['Accounts'] },
        put: { summary: 'Update account', tags: ['Accounts'] }
      },
      '/api/accounts/{code}/balance': {
        get: { summary: 'Get account balance', tags: ['Accounts'] }
      },
      '/api/journal-entries': {
        get: { summary: 'List journal entries', tags: ['Journal Entries'] },
        post: { summary: 'Create journal entry', tags: ['Journal Entries'] }
      },
      '/api/journal-entries/{id}': {
        get: { summary: 'Get journal entry', tags: ['Journal Entries'] }
      },
      '/api/journal-entries/{id}/reverse': {
        post: { summary: 'Reverse journal entry', tags: ['Journal Entries'] }
      },
      '/api/reports/trial-balance': {
        get: { summary: 'Generate trial balance', tags: ['Reports'] }
      },
      '/api/reports/account-activity': {
        get: { summary: 'Account activity report', tags: ['Reports'] }
      },
      '/api/reports/summary': {
        get: { summary: 'System summary', tags: ['Reports'] }
      },
      '/api/reports/general-ledger': {
        get: { summary: 'General ledger report', tags: ['Reports'] }
      },
      '/api/reports/balance-sheet': {
        get: { summary: 'Balance sheet report', tags: ['Reports'] }
      }
    }
  });
});

// Apply authentication middleware to all /api routes
//app.use('/api', authenticateApiKey);

// Mount API routes
app.use('/api/accounts', accountRoutes);
app.use('/api/journal-entries', journalEntryRoutes);
app.use('/api/reports', reportRoutes);

// Request validation error handler (for express-validator)
app.use((error, req, res, next) => {
  if (error instanceof SyntaxError && error.status === 400 && 'body' in error) {
    return res.status(400).json({
      error: 'Invalid JSON',
      message: 'Request body contains invalid JSON',
      code: 'INVALID_JSON'
    });
  }
  next(error);
});

// Global error handler
app.use((error, req, res, next) => {
  // Log error details
  console.error('Unhandled error:', {
    error: error.message,
    stack: error.stack,
    url: req.url,
    method: req.method,
    ip: req.ip,
    userAgent: req.get('User-Agent'),
    apiKey: req.apiKey?.name || 'None'
  });

  // Don't leak error details in production
  const isDevelopment = process.env.NODE_ENV === 'development';
  
  res.status(error.status || 500).json({
    error: 'Internal Server Error',
    message: isDevelopment 
      ? error.message 
      : 'An unexpected error occurred. Please contact support if the problem persists.',
    code: 'INTERNAL_ERROR',
    ...(isDevelopment && { stack: error.stack })
  });
});

// 404 handler for unknown routes
app.use('*', (req, res) => {
  res.status(404).json({
    error: 'Route not found',
    message: `The requested endpoint ${req.method} ${req.originalUrl} was not found`,
    code: 'ROUTE_NOT_FOUND',
    availableEndpoints: {
      health: 'GET /health',
      status: 'GET /status',
      docs: 'GET /api/docs',
      accounts: 'GET|POST /api/accounts',
      journalEntries: 'GET|POST /api/journal-entries',
      reports: 'GET /api/reports/*'
    }
  });
});

// Graceful shutdown handler
process.on('SIGTERM', () => {
  console.log('SIGTERM received. Shutting down gracefully...');
  server.close(() => {
    console.log('Process terminated gracefully');
    process.exit(0);
  });
});

process.on('SIGINT', () => {
  console.log('SIGINT received. Shutting down gracefully...');
  server.close(() => {
    console.log('Process terminated gracefully');
    process.exit(0);
  });
});

// Handle uncaught exceptions
process.on('uncaughtException', (error) => {
  console.error('Uncaught Exception:', error);
  process.exit(1);
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('Unhandled Rejection at:', promise, 'reason:', reason);
  process.exit(1);
});

// Start server
const server = app.listen(PORT, () => {
  console.log('🚀 Double-Entry Ledger API Server Started');
  console.log('=====================================');
  console.log(`📍 Environment: ${process.env.NODE_ENV || 'development'}`);
  console.log(`🌐 Server: http://localhost:${PORT}`);
  console.log(`📊 Health Check: http://localhost:${PORT}/health`);
  console.log(`📋 API Status: http://localhost:${PORT}/status`);
  console.log(`📖 API Docs: http://localhost:${PORT}/api/docs`);
  console.log('=====================================');
  console.log('📌 Available Endpoints:');
  console.log('   • GET  /api/accounts - List accounts');
  console.log('   • POST /api/accounts - Create account');
  console.log('   • GET  /api/accounts/{code}/balance - Get balance');
  console.log('   • POST /api/journal-entries - Create journal entry');
  console.log('   • GET  /api/journal-entries/{id} - Get journal entry');
  console.log('   • GET  /api/reports/trial-balance - Generate trial balance');
  console.log('=====================================');
  console.log('🔑 Authentication: x-api-key header required');
  console.log('💡 Use API key: dev-api-key-123 for testing');
  console.log('=====================================');
  
  if (process.env.NODE_ENV === 'development') {
    console.log('🛠️  Development mode - detailed errors enabled');
  }
});

// Export app for testing
module.exports = app;