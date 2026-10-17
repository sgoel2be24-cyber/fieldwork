import { z } from 'zod';
import { portalSchema } from './portals';

export const sourceSchema = z.object({
  provider: z.enum(['greenhouse', 'lever', 'smartrecruiters']),
  board: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/),
});
export const discoveryConfigSchema = z.object({
  enabled: z.boolean().default(false),
  intervalMinutes: z.union([z.literal(10), z.literal(15)]).default(15),
  roles: z.array(z.string().trim().min(1).max(80)).max(3).default([]),
  locations: z.array(z.string().trim().min(1).max(80)).max(3).default([]),
  employerNetwork: z.boolean().default(true),
  arbeitnow: z.boolean().default(true),
  webSearch: z.boolean().default(false),
  googleJobs: z.boolean().default(false),
  portals: z.array(portalSchema).max(3).default(['linkedin', 'naukri', 'indeed']),
  boards: z.array(sourceSchema).max(6).default([]),
});
export type DiscoveryConfig = z.infer<typeof discoveryConfigSchema>;
export const sourceReportSchema = z.object({
  source: z.string(),
  status: z.enum(['ok', 'partial', 'error', 'unconfigured', 'unsupported']),
  fetched: z.number(),
  matched: z.number(),
  skipped: z.number(),
  message: z.string(),
  totalAvailable: z.number().optional(),
  pages: z.number().optional(),
});
