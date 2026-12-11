/**
 * The optional HTTP transport adapter: a fetch-based `TransportPort` for hosts whose server
 * speaks HTTP. Zero dependencies; importing this subpath is the only way fetch enters the graph.
 */
export {
  createHttpTransport,
  HttpTransportError,
  type HttpFetch,
  type HttpTransportOptions,
} from './httpTransport.js';
