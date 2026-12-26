import assert from 'node:assert/strict';
import dns from 'node:dns/promises';
import { EventEmitter } from 'node:events';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';
import { Readable } from 'node:stream';
import test from 'node:test';
import { findMicrosoftStoreDownload } from './microsoft-store.js';

const installerUrl = 'https://get.microsoft.com/installer/download/9PLM9XGG6VKS?cid=website_cta_psi';
const catalogUrl = 'https://displaycatalog.mp.microsoft.com/v7.0/products/9PLM9XGG6VKS?market=US&languages=en-US';

test('uses the official Microsoft catalog only for matching installer URLs and catalog IDs', async (context) => {
  const lookup = context.mock.method(dns, 'lookup', async () => [{ address: '1.1.1.1', family: 4 }]);
  let productId = '9PLM9XGG6VKS';
  const request = context.mock.method(https, 'request', (
    url: URL, _options: https.RequestOptions, callback: (response: Readable) => void,
  ) => {
    assert.equal(url.href, catalogUrl);
    const body = JSON.stringify({
      Product: {
        ProductId: productId,
        LocalizedProperties: [{ ProductTitle: 'ChatGPT', PublisherName: 'OpenAI' }],
      },
    });
    const response = Object.assign(Readable.from([Buffer.from(body)]), { statusCode: 200, headers: {} });
    return Object.assign(new EventEmitter(), { end: () => callback(response) });
  });
  syncBuiltinESMExports();
  context.after(() => {
    lookup.mock.restore();
    request.mock.restore();
    syncBuiltinESMExports();
  });
  const signal = AbortSignal.timeout(1000);

  assert.equal(await findMicrosoftStoreDownload(installerUrl, 'https://get.microsoft.com.example.org/installer/download/9PLM9XGG6VKS', signal), undefined);
  assert.equal(await findMicrosoftStoreDownload(installerUrl, 'https://get.microsoft.com/installer/download/9PLM9XGG6VKZ', signal), undefined);
  assert.equal(request.mock.callCount(), 0);
  assert.deepEqual(await findMicrosoftStoreDownload(installerUrl, installerUrl, signal), {
    productId, productName: 'ChatGPT', publisher: 'OpenAI', catalogUrl,
  });
  productId = '9PLM9XGG6VKZ';
  assert.equal(await findMicrosoftStoreDownload(installerUrl, installerUrl, signal), undefined);
});

