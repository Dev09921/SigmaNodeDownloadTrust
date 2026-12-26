import { paymentMiddleware } from '@okxweb3/x402-express';
import { x402ResourceServer } from '@okxweb3/x402-core/server';
import { OKXFacilitatorClient } from '@okxweb3/x402-core';
import { ExactEvmScheme } from '@okxweb3/x402-evm/exact/server';
import type { RequestHandler } from 'express';
import { config } from './config.js';

export function createPaymentHandler(): RequestHandler {
  if (config.mode === 'local') return (_request, _response, next) => next();

  const { network, price, payTo, apiKey, secretKey, passphrase } = config.payment;
  if (!payTo || !/^0x[a-fA-F0-9]{40}$/.test(payTo) || /^0x0{40}$/.test(payTo)) {
    throw new Error('PAY_TO_ADDRESS must be a valid project wallet address');
  }
  if (!apiKey || !secretKey || !passphrase) throw new Error('Missing OKX facilitator credentials');
  const client = new OKXFacilitatorClient({ apiKey, secretKey, passphrase });
  const resourceServer = new x402ResourceServer(client);
  resourceServer.register(network as `eip155:${string}`, new ExactEvmScheme());
  return paymentMiddleware({
    'POST /api/verify': {
      accepts: [{scheme: 'exact', network: network as `eip155:${string}`, payTo, price}],
      description: 'Verify installer download source, publisher signature and SHA-256 integrity.',
      mimeType: 'application/json',
    },
  }, resourceServer);
}
