export function checkResume(text: string, skills: string[], description = '') {
  const problems: string[] = [];
  if (text.trim().length < 300) problems.push('Very little resume text was found.');
  if (!/[^\s@]+@[^\s@]+\.[^\s@]+/.test(text))
    problems.push('No email address found in the resume text.');
  if (!/experience|employment|career|work history/i.test(text))
    problems.push('Add a clear experience or career history section.');
  if (!/education|qualification|degree/i.test(text))
    problems.push('Check that education or qualifications are present.');
  const mentioned = skills.filter((s) => description.toLowerCase().includes(s.toLowerCase()));
  const missing = mentioned.filter((s) => !text.toLowerCase().includes(s.toLowerCase()));
  return { problems, missing, matched: mentioned.length - missing.length, total: mentioned.length };
}
