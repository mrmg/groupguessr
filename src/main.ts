import './styles.css';
import { botCount, startBots } from './game/bots';
import { GameClient } from './game/client';
import { Hub, LOCAL_PEER } from './game/hub';
import { pickRoundLocation } from './game/locations';
import { loadCountries, type CountryIndex } from './geo/countries';
import { parseFromHost } from './game/protocol';
import { loadMaps, onMapsAuthFailure } from './maps/load';
import { hostGame, joinGame, joinIdFromHash, joinLink } from './net/connect';
import { TransportError, type Transport } from './net/transport';
import { App } from './ui/app';
import { showLanding, showStatus, type LandingResult } from './ui/landing';
import { clientId } from './util/ids';

const root = document.getElementById('app')!;
const debug = new URLSearchParams(location.search).has('debug');

function explain(e: unknown): string {
  if (e instanceof TransportError) {
    switch (e.kind) {
      case 'host-not-found':
        return 'That game isn’t running any more. Ask the host for a fresh invite link.';
      case 'broker':
      case 'network':
      case 'timeout':
        return 'Couldn’t connect to the other players. The office network may be blocking peer-to-peer connections. Try again, or try another network.';
    }
  }
  return e instanceof Error ? e.message : 'Something went wrong.';
}

const KEY_REJECTED_HOST =
  'Google didn’t accept the Maps key. Check it’s copied correctly, the Maps JavaScript API is enabled, billing is on, and this website is allowed in the key’s restrictions.';
const KEY_REJECTED_JOIN = 'Google didn’t accept the host’s Maps key. Ask the host to check the key’s settings.';

async function boot(error?: string): Promise<void> {
  const choice = await showLanding(root, { joinId: joinIdFromHash(), error });
  try {
    if (choice.kind === 'host') await host(choice);
    else await join(choice);
  } catch (e) {
    console.error(e);
    await boot(explain(e));
  }
}

async function host(choice: Extract<LandingResult, { kind: 'host' }>) {
  if (!choice.key) throw new Error('Paste a Google Maps key to host a game.');
  showStatus(root, 'Setting up your game…');
  // Country borders for the country achievements; loads in the background.
  let countries: CountryIndex | null = null;
  void loadCountries().then((c) => (countries = c));
  const transport = await hostGame();
  try {
    showStatus(root, 'Loading Google Maps…');
    await loadMaps(choice.key);
  } catch (e) {
    transport.close();
    throw e;
  }

  let hub: Hub | null = null;
  const client = new GameClient((m) => hub?.receive(LOCAL_PEER, m));
  const theHub = (hub = new Hub({
    transport,
    mapsKey: choice.key,
    host: { name: choice.name, clientId: clientId() },
    deliverLocal: (m) => client.receive(m),
    pickLocation: () => pickRoundLocation(),
    countries: () => countries,
  }));
  // Rounds end on time even if no messages arrive (the hub also checks on every message).
  setInterval(() => theHub.tick(), 500);

  const app = new App(root, {
    client,
    debug,
    host: {
      inviteLink: joinLink(transport.selfId),
      setSettings: (s) => theHub.setSettings(s),
      start: () => theHub.startGame(),
      next: () => theHub.nextRound(),
      toLobby: () => theHub.toLobby(),
    },
  });
  onMapsAuthFailure(() => {
    theHub.close('The host’s Maps key stopped working, so the game has ended.');
    transport.close();
    app.end(KEY_REJECTED_HOST);
  });

  window.addEventListener('pagehide', () => {
    theHub.close('The host has left the game.');
    transport.close();
  });
  window.addEventListener('beforeunload', (e) => {
    if (theHub.roster.some((r) => !r.host && r.connected)) e.preventDefault();
  });

  const n = botCount();
  if (n > 0) startBots(theHub, n, client);
}

function waitForWelcome(client: GameClient, transport: Transport): Promise<void> {
  return new Promise((resolve, reject) => {
    const done = (err?: Error) => {
      clearTimeout(timer);
      offs.forEach((f) => f());
      if (err) reject(err);
      else resolve();
    };
    const timer = setTimeout(() => done(new TransportError('timeout', 'The host did not answer.')), 15_000);
    const offs = [
      client.on('welcome', () => done()),
      client.on('ended', () => done(new Error(client.endedReason ?? 'The game has ended.'))),
      transport.onPeerLeave(() => done(new TransportError('host-not-found', 'The host left.'))),
    ];
  });
}

async function join(choice: Extract<LandingResult, { kind: 'join' }>) {
  showStatus(root, 'Joining the game…');
  const transport = await joinGame(choice.hostId);
  const client = new GameClient((m) => transport.send(transport.hostId, m));
  transport.onMessage((_from, raw) => {
    const m = parseFromHost(raw);
    if (m) client.receive(m);
  });
  const welcomed = waitForWelcome(client, transport);
  client.hello(choice.name, clientId());
  await welcomed.catch((e: unknown) => {
    transport.close();
    throw e;
  });

  // Listen for the game ending from now on, even while Maps is still loading.
  let app: App | null = null;
  let endReason: string | null = null;
  const finish = (msg: string) => {
    endReason ??= msg;
    app?.end(msg);
  };
  client.on('ended', () => finish(client.endedReason ?? 'The game has ended.'));
  transport.onPeerLeave(() => finish('The host has left the game.'));
  window.addEventListener('pagehide', () => transport.close());

  try {
    showStatus(root, 'Loading Google Maps…');
    await loadMaps(client.mapsKey ?? '');
  } catch (e) {
    transport.close();
    throw e;
  }
  app = new App(root, { client, debug, host: null });
  onMapsAuthFailure(() => app?.end(KEY_REJECTED_JOIN));
  if (endReason) app.end(endReason);
}

void boot();
