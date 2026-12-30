/**
 * Public share ids for recipes
 * Feature: 018-recipes
 */

import { randomUUID } from 'crypto';
import { uuidToBase62 } from './dashboardId';

/** 22 random characters with no family or recipe id in them. */
export const generateShareId = (): string => uuidToBase62(randomUUID());

export const isValidShareId = (value: string): boolean => /^[0-9A-Za-z]{22}$/.test(value);
