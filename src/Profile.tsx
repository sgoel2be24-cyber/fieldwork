import { useState } from 'react';
import { Plus, Trash2, Save, UserRound, Compass, NotebookPen } from 'lucide-react';
import { type Profile as ProfileType, uid } from './model';
import { dispatch } from './dispatch';
import { Field, type Run } from './ui';
const split = (value: string) =>
  value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
export function Profile({ profile, run }: { profile: ProfileType; run: Run }) {
  const [p, setP] = useState(() => structuredClone(profile));
  const set = <K extends keyof ProfileType>(key: K, value: ProfileType[K]) =>
    setP((p) => ({ ...p, [key]: value }));
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void run(() => dispatch({ type: 'PROFILE', payload: p }), 'Profile and preferences saved.');
      }}
    >
      <div className="page-heading">
        <div>
          <p className="eyebrow">THE FOUNDATION</p>
          <h1>A search that fits you.</h1>
          <p>Your experience and preferences guide every application.</p>
        </div>
        <button className="button primary" type="submit">
          <Save size={16} /> Save profile
        </button>
      </div>
      <section className="panel form-panel">
        <h2>
          <UserRound size={18} /> Personal details
        </h2>
        <div className="form-grid">
          {(
            ['fullName', 'email', 'phone', 'headline', 'location', 'linkedin', 'website'] as const
          ).map((k) => (
            <Field
              key={k}
              label={
                {
                  fullName: 'Full name',
                  email: 'Email address',
                  phone: 'Phone number',
                  headline: 'Professional headline',
                  location: 'Current location',
                  linkedin: 'LinkedIn URL',
                  website: 'Website or portfolio',
                }[k]
              }
            >
              <input
                type={k === 'email' ? 'email' : 'text'}
                value={p[k]}
                onChange={(e) => set(k, e.target.value)}
                maxLength={k === 'fullName' ? 150 : 300}
              />
            </Field>
          ))}
        </div>
      </section>
      <section className="panel form-panel">
        <h2>
          <Compass size={18} /> Your next role
        </h2>
        <p className="muted">
          Change these whenever your plans change. Commas separate multiple choices.
        </p>
        <div className="form-grid">
          <Field label="Target roles" hint="For example: Operations Manager, General Manager">
            <input
              defaultValue={p.targetRoles.join(', ')}
              onChange={(e) => set('targetRoles', split(e.target.value))}
            />
          </Field>
          <Field label="Preferred locations" hint="Cities, countries, or Remote">
            <input
              defaultValue={p.targetLocations.join(', ')}
              onChange={(e) => set('targetLocations', split(e.target.value))}
            />
          </Field>
          <Field label="Skills">
            <input
              defaultValue={p.skills.join(', ')}
              onChange={(e) => set('skills', split(e.target.value))}
            />
          </Field>
          <Field label="Excluded companies">
            <input
              defaultValue={p.excludedCompanies.join(', ')}
              onChange={(e) => set('excludedCompanies', split(e.target.value))}
            />
          </Field>
          <Field
            label="Work authorization / sponsorship"
            hint="Keep your exact circumstances here. Yes/no form answers must be saved explicitly below."
          >
            <input
              value={p.workAuthorization}
              onChange={(e) => set('workAuthorization', e.target.value)}
            />
          </Field>
          <Field label="Notice period">
            <input value={p.noticePeriod} onChange={(e) => set('noticePeriod', e.target.value)} />
          </Field>
          <Field label="Salary expectation" hint="Include currency and annual/monthly basis.">
            <input
              value={p.salaryExpectation}
              onChange={(e) => set('salaryExpectation', e.target.value)}
            />
          </Field>
        </div>
      </section>
      <section className="panel form-panel">
        <h2>
          <NotebookPen size={18} /> Career evidence
        </h2>
        <p className="muted">
          Add achievements and project stories in your own words. The agent can select these
          passages for applications.
        </p>
        {p.facts.map((fact, i) => (
          <div className="repeat-row" key={fact.id}>
            <Field label={`Achievement ${i + 1}`}>
              <textarea
                value={fact.text}
                required
                maxLength={3000}
                onChange={(e) =>
                  set(
                    'facts',
                    p.facts.map((f) => (f.id === fact.id ? { ...f, text: e.target.value } : f)),
                  )
                }
              />
            </Field>
            <button
              type="button"
              className="icon-button"
              aria-label={`Remove achievement ${i + 1}`}
              onClick={() =>
                set(
                  'facts',
                  p.facts.filter((f) => f.id !== fact.id),
                )
              }
            >
              <Trash2 size={16} />
            </button>
          </div>
        ))}
        <button
          type="button"
          className="button"
          onClick={() => set('facts', [...p.facts, { id: uid(), text: '' }])}
        >
          <Plus size={16} /> Add achievement
        </button>
      </section>
      <section className="panel form-panel">
        <h2>Reusable answers</h2>
        <p className="muted">
          Save exact question-and-answer pairs, including eligibility answers. Existing answers in a
          form are left unchanged.
        </p>
        {p.answers.map((answer, i) => (
          <div className="answer-row" key={i}>
            <Field label={`Question ${i + 1}`}>
              <input
                required
                value={answer.question}
                onChange={(e) =>
                  set(
                    'answers',
                    p.answers.map((a, n) => (n === i ? { ...a, question: e.target.value } : a)),
                  )
                }
              />
            </Field>
            <Field label={`Answer ${i + 1}`}>
              <textarea
                required
                value={answer.answer}
                onChange={(e) =>
                  set(
                    'answers',
                    p.answers.map((a, n) => (n === i ? { ...a, answer: e.target.value } : a)),
                  )
                }
              />
            </Field>
            <button
              type="button"
              className="icon-button"
              aria-label={`Remove answer ${i + 1}`}
              onClick={() =>
                set(
                  'answers',
                  p.answers.filter((_, n) => n !== i),
                )
              }
            >
              <Trash2 size={16} />
            </button>
          </div>
        ))}
        <button
          type="button"
          className="button"
          onClick={() => set('answers', [...p.answers, { question: '', answer: '' }])}
        >
          <Plus size={16} /> Add reusable answer
        </button>
      </section>
      <button className="button primary" type="submit">
        <Save size={16} /> Save profile
      </button>
    </form>
  );
}
