import { MqttRelay } from './MqttRelay';
import { RELAY_BROKERS } from './RelayRoyale';

/**
 * "Can this device reach a room relay at all?" — the question a school
 * Chromebook cannot answer with devtools.
 *
 * Each broker is opened, subscribed to a private probe topic, sent one message
 * and closed again. A broker that answers proves the whole path works: DNS,
 * TLS, the WebSocket upgrade and MQTT's CONNACK/SUBSCRIBE/PUBLISH. A broker that
 * does not is either blocked by the network or down, which is exactly what the
 * pilot needs to know before blaming the room code.
 *
 * Nothing is written outside the probe topic and nothing needs an account.
 */
const PROBE_TIMEOUT_MS = 5000;
const ECHO_TIMEOUT_MS = 1500;
const SUBSCRIBE_SETTLE_MS = 450;

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function relayLabel(target) {
  try {
    const url = new URL(target.url);
    return `${url.hostname}:${url.port || '443'}`;
  } catch {
    return String(target.url);
  }
}

export async function probeRelay(target, { timeoutMs = PROBE_TIMEOUT_MS } = {}) {
  const relay = new MqttRelay({
    url: target.url,
    username: target.username,
    password: target.password,
    clientId: `vc3probe-${Math.random().toString(36).slice(2, 8)}`,
  });
  const topic = `vc3probe/${relay.clientId}`;
  const label = relayLabel(target);
  let echoedAt = 0;
  let publishedAt = 0;
  relay.onMessage = (incoming) => {
    if (incoming === topic && publishedAt && !echoedAt) echoedAt = performance.now();
  };

  const started = performance.now();
  try {
    await relay.connect(timeoutMs);
  } catch (error) {
    relay.close();
    return {
      id: target.url,
      label,
      ok: false,
      reason: error?.message === 'CONNECT_TIMEOUT' ? 'no answer' : 'blocked',
    };
  }
  const connectMs = Math.round(performance.now() - started);

  relay.subscribe(topic);
  await delay(SUBSCRIBE_SETTLE_MS);
  publishedAt = performance.now();
  relay.publish(topic, 'probe');
  while (!echoedAt && performance.now() - publishedAt < ECHO_TIMEOUT_MS) {
    await delay(60);
  }
  relay.close();

  return {
    id: target.url,
    label,
    ok: true,
    connectMs,
    rtt: echoedAt ? Math.round(echoedAt - publishedAt) : null,
  };
}

/** Probe every relay in parallel; the slowest one bounds the wait. */
export function checkRelays(targets = RELAY_BROKERS, options) {
  return Promise.all(targets.map((target) => probeRelay(target, options)));
}
