import { describe, expect, it } from 'vitest';
import { createEssaySchema } from './essay';
import { createSubmitCaseSchema } from './profile';
import { createPersonalEventSchema } from './timeline';

const t = (key: string) => key;

describe('form validation', () => {
  it('keeps essay limits and required-field messages', () => {
    const essay = createEssaySchema(t);
    expect(essay.safeParse({ title: 'A'.repeat(200), content: 'x'.repeat(50_000) }).success).toBe(
      true
    );
    expect(essay.safeParse({ title: 'A'.repeat(201), content: 'x' }).success).toBe(false);
    expect(essay.safeParse({ title: 'A', content: 'x'.repeat(50_001) }).success).toBe(false);
    expect(essay.safeParse({ title: '', content: '' }).error?.issues).toMatchObject([
      { path: ['title'], message: 'validation.titleRequired' },
      { path: ['content'], message: 'validation.contentRequired' },
    ]);
  });

  it('keeps case visibility private to its two supported audiences', () => {
    const submission = createSubmitCaseSchema(t);
    const data = { year: '2027', result: 'ADMITTED' };
    expect(submission.parse(data).visibility).toBe('ANONYMOUS');
    expect(submission.parse({ ...data, visibility: 'VERIFIED_ONLY' }).visibility).toBe(
      'VERIFIED_ONLY'
    );
    expect(submission.safeParse({ ...data, visibility: 'PUBLIC' }).success).toBe(false);
  });

  it('returns translated timeline errors and coerces event priority', () => {
    const event = createPersonalEventSchema(t);
    const data = { title: 'Exam', category: 'TEST', deadline: '2027-01-01' };
    expect(event.parse(data).priority).toBe(3);
    expect(event.parse({ ...data, priority: '5' }).priority).toBe(5);
    expect(event.safeParse({ ...data, priority: 6 }).success).toBe(false);
    for (const [field, message] of [
      ['category', 'validation.categoryRequired'],
      ['deadline', 'validation.dateRequired'],
    ]) {
      expect(event.safeParse({ ...data, [field]: undefined }).error?.issues).toMatchObject([
        { path: [field], message },
      ]);
    }
  });
});
