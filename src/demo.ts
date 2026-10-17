import { initialState, fingerprint, type AppState } from './model';
export async function demoState(origin = 'http://127.0.0.1:5187'): Promise<AppState> {
  const s = initialState();
  s.settings.demoMode = true;
  s.profile = {
    ...s.profile,
    fullName: 'Alex Morgan',
    email: 'alex@example.com',
    phone: '+44 7700 900000',
    location: 'Remote',
    headline: 'Operations leader',
    targetRoles: ['Operations'],
    targetLocations: ['Remote'],
    skills: ['Operations', 'Process improvement', 'Team leadership'],
    facts: [
      { id: 'demo-fact', text: 'Led a team of 12 and reduced order processing time by 25%.' },
    ],
  };
  s.resumes = [
    {
      id: 'demo-resume',
      name: 'Example career resume',
      text: 'Alex Morgan\nalex@example.com\nEXPERIENCE\nOperations Manager, Example Company, 2018–2025\nLed a team of 12 and reduced order processing time by 25%.\nManaged supplier relationships and operational reporting.\nEDUCATION\nBachelor of Business Administration\nSKILLS\nOperations, Process improvement, Team leadership',
      createdAt: new Date().toISOString(),
    },
  ];
  s.settings.defaultResumeId = 'demo-resume';
  s.jobs = [
    {
      id: 'demo-job',
      title: 'Operations Manager',
      company: 'Example Company',
      location: 'Remote',
      url: origin + '/demo/application.html',
      description:
        'A fictional application for testing. Lead operations, improve processes and manage a team. No data leaves this test page.',
      source: 'Demo',
      savedAt: new Date().toISOString(),
      status: 'prepared',
      note: 'Fictional example. This form never sends an application.',
    },
  ];
  s.plans = [
    {
      id: 'demo-plan',
      jobId: 'demo-job',
      resumeId: 'demo-resume',
      profileFingerprint: await fingerprint(s.profile),
      resumeText: s.resumes[0].text,
      createdAt: new Date().toISOString(),
      demo: true,
      draft: {
        summary: {
          text: 'Operations leader with hands-on team experience.',
          evidence: [
            {
              sourceId: 'resume',
              quote: 'Led a team of 12 and reduced order processing time by 25%.',
            },
          ],
        },
        highlights: [],
        coverLetter: 'Demo draft only. No AI request was made.',
        missingRequirements: [],
        questionsForApplicant: [],
      },
    },
  ];
  s.jobs[0].planId = 'demo-plan';
  return s;
}
