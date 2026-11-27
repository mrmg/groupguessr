import './styles.css';
import { botCount, startBots } from './game/bots';
import { GameClient } from './game/client';
import { Hub, LOCAL_PEER } from './game/hub';
import { parseFromHost } from './game/protocol';
import { findStart } from './game/starts';
import { loadMaps, onMapsAuthFailure } from './maps/load';
import { hostGame, joinGame, joinIdFromHash, joinLink } from './net/connect';
import { TransportError, type Transport } from './net/transport';
import { GameScreen } from './ui/game-screen';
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
  const transport = await hostGame();
  let hub: Hub | null = null;
  const client = new GameClient((m) => hub?.receive(LOCAL_PEER, m));
  hub = new Hub({
    transport,
    mapsKey: choice.key,
    host: { name: choice.name, clientId: clientId() },
    deliverLocal: (m) => client.receive(m),
  });
  const theHub = hub;

  try {
    showStatus(root, 'Loading Street View…');
    await loadMaps(choice.key);
  } catch (e) {
    transport.close();
    throw e;
  }

  const screen = new GameScreen(root, {
    client,
    isHost: true,
    inviteLink: joinLink(transport.selfId),
    debug,
    onNewSpot: async () => theHub.setStart(await findStart()),
  });
  onMapsAuthFailure(() => {
    theHub.close('The host’s Maps key stopped working, so the game has ended.');
    transport.close();
    screen.end(KEY_REJECTED_HOST);
  });

  const leave = () => {
    theHub.close('The host has left the game.');
    transport.close();
  };
  window.addEventListener('pagehide', leave);
  window.addEventListener('beforeunload', (e) => {
    if (theHub.roster.some((r) => !r.host && r.connected)) e.preventDefault();
  });

  const n = botCount();
  if (n > 0) startBots(theHub, n, () => client.start);

  try {
    theHub.setStart(await findStart());
    screen.hud.toast('You’re hosting. Use “Copy invite link” to bring colleagues in.', 5000);
  } catch (e) {
    screen.hud.toast(explain(e), 8000);
  }
}

function waitForWelcome(client: GameClient, transport: Transport): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      off();
      offLeave();
      offEnded();
      reject(new TransportError('timeout', 'The host did not answer.'));
    }, 15_000);
    const off = client.on('welcome', () => {
      clearTimeout(timer);
      off();
      offLeave();
      offEnded();
      resolve();
    });
    const offLeave = transport.onPeerLeave(() => {
      clearTimeout(timer);
      off();
      offLeave();
      offEnded();
      reject(new TransportError('host-not-found', 'The host left.'));
    });
    const offEnded = client.on('ended', () => {
      clearTimeout(timer);
      off();
      offLeave();
      offEnded();
      reject(new Error(client.endedReason ?? 'The game has ended.'));
    });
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
  try {
    await welcomed;
    showStatus(root, 'Loading Street View…');
    await loadMaps(client.mapsKey ?? '');
  } catch (e) {
    transport.close();
    throw e;
  }

  const screen = new GameScreen(root, { client, isHost: false, inviteLink: null, debug });
  onMapsAuthFailure(() => screen.end(KEY_REJECTED_JOIN));
  client.on('ended', () => screen.end(client.endedReason ?? 'The game has ended.'));
  transport.onPeerLeave(() => screen.end('The host has left the game.'));
  window.addEventListener('pagehide', () => transport.close());
}

void boot();
