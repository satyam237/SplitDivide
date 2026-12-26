import { z } from 'zod';

const id = z.string().min(1).max(64).regex(/^[a-zA-Z0-9-]+$/);
const interval = z.enum(['weekly', 'monthly']);
const isoDate = z.iso.date();

export const scheduleRuleSchema = z.object({
  id: z.uuid(),
  groupId: id,
  expenseId: id,
  interval,
  date: isoDate,
  anchor: z.int().min(1).max(31),
  active: z.boolean(),
  createdBy: id,
});
export type ScheduleRule = z.infer<typeof scheduleRuleSchema>;

export const schedulePreferencesSchema = z.object({
  alerts: z.boolean(),
  quietStart: z.int().min(0).max(23),
  quietEnd: z.int().min(0).max(23),
  cooldownMinutes: z.int().min(15).max(10_080),
  timezone: z.string().min(1).max(64),
  lastDeliveredAt: z.iso.datetime().nullish(),
});
export type SchedulePreferences = z.infer<typeof schedulePreferencesSchema>;

export const scheduleStateSchema = z.object({
  rules: z.array(scheduleRuleSchema).max(200),
  preferences: schedulePreferencesSchema,
});
export type ScheduleState = z.infer<typeof scheduleStateSchema>;

const preferenceInput = schedulePreferencesSchema.omit({ lastDeliveredAt: true });
export const scheduleRequestSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('createRule'), groupId: id, expenseId: id, interval, date: isoDate,
    anchor: z.int().min(1).max(31).optional(),
  }),
  z.strictObject({ type: z.literal('advanceRule'), id: z.uuid(), date: isoDate }),
  z.strictObject({ type: z.literal('cancelRule'), id: z.uuid() }),
  z.strictObject({ type: z.literal('preferences'), ...preferenceInput.shape }),
]);
export type ScheduleRequest = z.infer<typeof scheduleRequestSchema>;
