import { signRequestHeaders, type Direction } from '@/services/age-verification/connector/signing';
import {
  createSignedEventsClient,
  type SignedEventsRequest,
  type SignEventsOptions,
} from './signedEvents';

/** The keys the server checks a service's events with, and signs its own requests with: one per direction. */
export const AGE_EVENTS_SECRET = process.env.AGE_VERIFICATION_EVENTS_SECRET as string;

export const AGE_EVENTS_PATH = '/api/age-verification/events';

export type SignVerifierEventsOptions = SignEventsOptions<Direction>;

export type SignedVerifierEvents = SignedEventsRequest;

const client = createSignedEventsClient<Direction>({
  signRequestHeaders,
  secret: AGE_EVENTS_SECRET,
  path: AGE_EVENTS_PATH,
  defaultDirection: 'verifier-to-keres',
});

/** The request an age-verification service would make to deliver these events: the JSON `{ events }`, signed. */
export const signVerifierEvents = client.signEvents;

/** Sends a request to the events route as it is - the same one twice is a replay. */
export const sendVerifierEvents = client.sendEvents;

/** Delivers events to the server the way a service does, and returns what the server answered. */
export const postVerifierEvents = client.postEvents;
