import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
export default defineConfig({ plugins:[react()], test:{ environment:'node', include:['src/**/*.test.ts'], pool:'threads', poolOptions:{threads:{singleThread:true}}, fileParallelism:false, reporters:['dot'] } });
