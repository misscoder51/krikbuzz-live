import http from 'http';
import { createApp } from './app';
import { getEnv } from './config/env';
import { disconnectPrisma, getPrisma } from './config/prisma';
import { DEMO_MATCH_ID } from './cricket/demoConfig';
import { attachWebSocketServer } from './realtime/websocketServer';
import {
  recoverUnscoredCompletedOvers,
  scoreCompletedOver
} from './services/prediction.service';
import {
  startCommentaryWorker,
  stopCommentaryWorker
} from './commentary/commentaryQueue';
import { setCommentaryBroadcastListener } from './commentary/commentaryService';
import { setChatBroadcastListener } from './services/chat.service';
import {
  setBallBroadcastListener,
  setOverCompletedListener,
  startDemoSimulator,
  stopDemoSimulator
} from './services/simulator.service';

async function bootstrap(): Promise<void> {
  // Validate required environment variables before initializing the server.
  const env = getEnv();
  const prisma = getPrisma();
  const app = createApp();

  // Share a single HTTP server and PORT across Express REST APIs and native `ws` WebSockets.
  const server = http.createServer(app);
  const wsHub = attachWebSocketServer(server);
  setBallBroadcastListener((ball, scoreboard) => {
    wsHub.broadcastBall(ball, scoreboard);
  });

  setChatBroadcastListener((message) => {
    wsHub.broadcastChat({
      id: message.id,
      matchId: message.matchId,
      user: message.user,
      text: message.text,
      createdAt: message.createdAt
    });
  });

  setCommentaryBroadcastListener((view) => {
    wsHub.broadcastCommentary({
      matchId: view.matchId,
      ballId: view.ballId,
      ballSeq: view.ballSeq,
      text: view.text,
      status: view.status
    });
  });

  // Score completed overs idempotently AFTER ball broadcast, then notify leaderboard subscribers.
  setOverCompletedListener(async (event) => {
    const scored = await scoreCompletedOver(
      event.matchId,
      event.cycleId,
      event.innings,
      event.overNumber
    );
    if (scored.scoredCount > 0) {
      wsHub.broadcastLeaderboard(event.matchId, event.cycleId);
    }
  });

  let shuttingDown = false;

  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    console.log(`[server] Received ${signal}. Shutting down gracefully...`);

    const forceExitTimer = setTimeout(() => {
      console.error('[server] Forced exit after shutdown timeout.');
      process.exit(1);
    }, 10000);
    forceExitTimer.unref();

    try {
      await stopDemoSimulator();
      await stopCommentaryWorker();
      setBallBroadcastListener(null);
      setOverCompletedListener(null);
      setChatBroadcastListener(null);
      setCommentaryBroadcastListener(null);
    } catch (simError) {
      console.error('[server] Error stopping simulator:', simError);
      process.exitCode = 1;
    }

    try {
      await wsHub.close();
    } catch (wsError) {
      console.error('[server] Error closing WebSocket hub:', wsError);
      process.exitCode = 1;
    }

    server.close(async (closeError) => {
      if (closeError) {
        console.error('[server] Error closing HTTP server:', closeError);
        process.exitCode = 1;
      }

      try {
        await disconnectPrisma();
      } catch (dbError) {
        console.error('[server] Error disconnecting Prisma:', dbError);
        process.exitCode = 1;
      }

      clearTimeout(forceExitTimer);
      console.log('[server] Shutdown complete.');
      process.exit();
    });
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  try {
    await prisma.$connect();
    console.log('[server] Connected to PostgreSQL via Prisma.');
  } catch (error) {
    console.error('[server] Failed to connect to PostgreSQL:', error);
    await disconnectPrisma();
    process.exit(1);
  }

  // Start the always-live deterministic demo simulator automatically.
  try {
    const simResult = await startDemoSimulator();
    console.log(
      `[server] Demo simulator running (started=${simResult.started}, interval=${simResult.intervalMs}ms).`
    );
    // Recover any completed overs that still have unscored predictions from prior runs.
    const recovered = await recoverUnscoredCompletedOvers(DEMO_MATCH_ID);
    if (recovered.length > 0) {
      console.log(`[server] Recovered ${recovered.length} completed over(s) with pending predictions.`);
    }
    // Start async durable commentary worker (concurrency=1, never blocks ball broadcasts).
    const commResult = startCommentaryWorker();
    console.log(
      `[server] Commentary worker running (started=${commResult.started}, interval=${commResult.intervalMs}ms).`
    );
  } catch (error) {
    console.error(
      '[server] Failed to start demo simulator:',
      error instanceof Error ? error.message : error
    );
    await disconnectPrisma();
    process.exit(1);
  }

  server.listen(env.PORT, () => {
    console.log(`[server] Krikbuzz Live listening on port ${env.PORT} (${env.NODE_ENV})`);
  });
}

bootstrap().catch((error) => {
  console.error('[server] Startup failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
