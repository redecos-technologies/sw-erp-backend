import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { app } from '../../app.js';

describe('Health Check Endpoint (Integration)', () => {
  it('GET /api/v1/health should return 200 with expected payload', async () => {
    const response = await request(app).get('/api/v1/health');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      success: true,
      message: 'Single Window ERP API is running',
    });
  });

  it('GET /api/v1/non-existent-route should return 404 with structured error', async () => {
    const response = await request(app).get('/api/v1/non-existent-route');

    expect(response.status).toBe(404);
    expect(response.body).toEqual({
      success: false,
      error: {
        message: 'The requested endpoint was not found on this server',
      },
    });
  });
});
