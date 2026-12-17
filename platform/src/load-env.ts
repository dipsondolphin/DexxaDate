import {loadEnvFile} from 'node:process';
// Loaded before Nest imports so feature flags see the mounted configuration.
if(process.env.PLATFORM_ENV_FILE)loadEnvFile(process.env.PLATFORM_ENV_FILE);
