import { defineTool } from 'eve/tools';
import { z } from 'zod';
import { jobSchema, profileSchema, resumeSchema } from '../../src/model';
import { prepareApplication } from '../../server/fireworks';
export default defineTool({
  description:
    'Prepare a source-cited resume plan for a supplied job and applicant. Does not submit an application.',
  inputSchema: z.object({ profile: profileSchema, resume: resumeSchema, job: jobSchema }),
  async execute({ profile, resume, job }) {
    return prepareApplication(profile, resume, job, {
      apiKey: process.env.FIREWORKS_API_KEY,
      model: process.env.FIREWORKS_MODEL,
    });
  },
});
