import { randomUUID } from "node:crypto";

import { ObjectId } from "mongodb";

/**
 * Identifier for a new document. Not every database adds one, so the plug-in
 * does.
 * @returns {string} Identifier
 */
export const newId = () => randomUUID();

/**
 * Identifier as stored, from its text form. Documents written before 1.3.0
 * were given an ObjectId by MongoDB, which reads as 24 hexadecimal digits.
 * @param {string|ObjectId} id - Identifier
 * @returns {string|ObjectId} Identifier
 */
export const toId = (id) =>
  typeof id === "string" && /^[\da-f]{24}$/i.test(id) ? new ObjectId(id) : id;
