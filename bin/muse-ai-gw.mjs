#!/usr/bin/env node
// muse-ai-gw — entry point. All logic lives in lib/cli.mjs.
import { main } from '../lib/cli.mjs';

process.exitCode = await main(process.argv.slice(2));
