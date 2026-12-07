import type { PrismaClient } from '@prisma/client';
import { seedDeadlines20262027 } from '../../../prisma/seed-deadlines-2026-2027';

describe('2027 entry deadline seed', () => {
  it('writes only the selected official Stanford and MIT deadlines with source evidence', async () => {
    const schools: Record<string, string> = {
      'stanford university': 'stanford',
      'princeton university': 'princeton',
      'massachusetts institute of technology': 'mit',
    };
    const saved = new Map<
      string,
      { date: string; source: string; notes: string }
    >();
    const findFirst = jest.fn(({ where }: { where: { nameNorm: string } }) => {
      const id = schools[where.nameNorm];
      return Promise.resolve(id ? { id, name: where.nameNorm } : null);
    });
    const upsert = jest.fn(
      ({
        create,
      }: {
        create: {
          schoolId: string;
          year: number;
          round: string;
          applicationDeadline: Date;
          source: string;
          notes: string;
        };
      }) => {
        saved.set(`${create.schoolId}:${create.year}:${create.round}`, {
          date: create.applicationDeadline.toISOString().slice(0, 10),
          source: create.source,
          notes: create.notes,
        });
        return Promise.resolve();
      },
    );
    const prisma = {
      school: { findFirst },
      schoolDeadline: { upsert },
    } as unknown as PrismaClient;

    await seedDeadlines20262027(prisma, [
      'Stanford University',
      'Massachusetts Institute of Technology',
    ]);

    expect(saved.size).toBe(4);
    expect(saved.get('stanford:2027:REA')?.date).toBe('2026-11-01');
    expect(saved.get('stanford:2027:RD')).toMatchObject({
      date: '2027-01-05',
      source: expect.stringMatching(/:CONFIRMED$/),
      notes: expect.stringContaining(
        'https://admission.stanford.edu/apply/first-year/index.html',
      ),
    });
    expect(saved.get('mit:2027:EA')?.date).toBe('2026-11-01');
    expect(saved.get('mit:2027:RD')).toMatchObject({
      date: '2027-01-04',
      source: expect.stringMatching(/:CONFIRMED$/),
      notes: expect.stringContaining(
        'https://mitadmissions.org/apply/firstyear/deadlines-requirements/',
      ),
    });
  });
});
