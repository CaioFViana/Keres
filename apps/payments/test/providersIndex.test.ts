import { describe, expect, it } from 'vitest';
import { loadConfig, type PaymentsConfig } from '../src/config';
import { createMockProvider } from '../src/providers/mock';
import { activeProviders, connectorCapabilities, providerFor } from '../src/providers/index';

const BASE = {
  KERES_CONNECTOR_SECRET: 'connector-secret-0123456789abcdef',
  KERES_BASE_URL: 'http://127.0.0.1:3000',
  KERES_EVENTS_SECRET: 'events-secret-0123456789abcdef-00',
  PUBLIC_BASE_URL: 'http://127.0.0.1:3101',
} as NodeJS.ProcessEnv;

function configWith(extra: Record<string, string>): PaymentsConfig {
  return loadConfig({ ...BASE, ...extra });
}

describe('activeProviders', () => {
  it('registers only the providers whose keys are present', () => {
    expect(activeProviders(configWith({}))).toEqual([]);
    const paypal = activeProviders(configWith({ PAYPAL_CLIENT_ID: 'id', PAYPAL_SECRET: 's' }));
    expect(paypal.flatMap((provider) => provider.methodIds)).toEqual(['paypal']);
    const stripe = activeProviders(
      configWith({ STRIPE_SECRET_KEY: 'sk', STRIPE_WEBHOOK_SECRET: 'whsec' }),
    );
    expect(stripe.flatMap((provider) => provider.methodIds)).toEqual(['googlepay']);
  });

  it('registers the mock only on a loopback public address', () => {
    const loopback = activeProviders(configWith({ MOCK_METHODS: 'true' }));
    expect(loopback.flatMap((provider) => provider.methodIds)).toEqual(['mock']);
    const public_ = loadConfig({
      ...BASE,
      MOCK_METHODS: 'true',
      PUBLIC_BASE_URL: 'https://buy.keres.me',
    });
    expect(activeProviders(public_)).toEqual([]);
  });
});

describe('providerFor', () => {
  it('finds the provider by method id and misses cleanly', () => {
    const mock = createMockProvider();
    expect(providerFor([mock], 'mock')).toBe(mock);
    expect(providerFor([mock], 'paypal')).toBeUndefined();
    expect(providerFor([], 'mock')).toBeUndefined();
  });
});

describe('connectorCapabilities', () => {
  it('advertises nothing with no providers and no store cancellation', () => {
    expect(connectorCapabilities([])).toEqual([]);
    expect(connectorCapabilities([], configWith({}))).toEqual([]);
  });

  it('advertises status, cancel and reconcile from a full provider', () => {
    expect(connectorCapabilities([createMockProvider()])).toEqual([
      'status',
      'cancel',
      'reconcile',
    ]);
  });

  it('advertises cancel for the store when Play can be cancelled from here', () => {
    const withPackage = configWith({
      PLAY_ENDPOINT_SECRET: 'play-secret-0123456789abcdef-0000',
      PLAY_PACKAGE_NAME: 'me.keres.client',
    });
    expect(connectorCapabilities([], withPackage)).toEqual(['cancel']);
    const mockPlay = configWith({
      PLAY_ENDPOINT_SECRET: 'play-secret-0123456789abcdef-0000',
      PLAY_MOCK: 'true',
    });
    expect(connectorCapabilities([], mockPlay)).toEqual(['cancel']);
  });
});
