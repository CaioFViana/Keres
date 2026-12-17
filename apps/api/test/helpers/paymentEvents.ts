import { signRequestHeaders, type Direction } from '@/services/payments/connector/signing';
import {
  createSignedEventsClient,
  type SignedEventsRequest,
  type SignEventsOptions as BaseSignEventsOptions,
} from './signedEvents';

/** The keys the server checks a connector's events with, and signs its own requests with: one per direction. */
export const EVENTS_SECRET = process.env.PAYMENT_EVENTS_SECRET as string;
export const CONNECTOR_SECRET = process.env.PAYMENT_CONNECTOR_SECRET as string;

export const EVENTS_PATH = '/api/payments/events';

export type SignEventsOptions = BaseSignEventsOptions<Direction>;

export type SignedEvents = SignedEventsRequest;

const client = createSignedEventsClient<Direction>({
  signRequestHeaders,
  secret: EVENTS_SECRET,
  path: EVENTS_PATH,
  defaultDirection: 'connector-to-keres',
});

/** The request a payment connector would make to deliver these events: the JSON `{ events }`, signed. */
export const signEvents = client.signEvents;

/** Sends a request to the events route as it is - the same one twice is a replay. */
export const sendEvents = client.sendEvents;

/** Delivers events to the server the way a connector does, and returns what the server answered. */
export const postEvents = client.postEvents;
