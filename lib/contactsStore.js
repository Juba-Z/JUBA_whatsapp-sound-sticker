import { randomUUID } from 'crypto';
import { promises as fs } from 'fs';
import path from 'path';
import { getDataRoot, normalizeWhatsAppPhone } from './sessionManager.js';

function getContactsPath() {
  return path.join(getDataRoot(), 'contacts.json');
}

async function readContactsFile() {
  const filePath = getContactsPath();
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }
}

async function writeContactsFile(contacts) {
  const filePath = getContactsPath();
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${randomUUID()}.tmp`;
  await fs.writeFile(tmpPath, JSON.stringify(contacts, null, 2), 'utf8');
  await fs.rename(tmpPath, filePath);
}

export async function listContacts() {
  return readContactsFile();
}

export async function addContact({ name, countryCode = '', phone }) {
  const cleanName = String(name || '').trim();
  if (!cleanName) {
    throw new Error('يرجى إدخال اسم جهة الاتصال.');
  }

  const cleanCc = String(countryCode || '').replace(/\D/g, '');
  const normalizedDigits = normalizeWhatsAppPhone(phone, cleanCc);
  const localPhone = cleanCc && normalizedDigits.startsWith(cleanCc)
    ? normalizedDigits.slice(cleanCc.length)
    : normalizedDigits;

  const contacts = await readContactsFile();

  // Avoid duplicates for the same normalized phone number
  const existing = contacts.find(
    (c) => normalizeWhatsAppPhone(c.phone, c.countryCode) === normalizedDigits
  );
  if (existing) {
    existing.name = cleanName;
    existing.countryCode = cleanCc;
    existing.phone = localPhone;
    await writeContactsFile(contacts);
    return existing;
  }

  const entry = {
    id: randomUUID(),
    name: cleanName,
    countryCode: cleanCc,
    phone: localPhone
  };
  contacts.push(entry);
  await writeContactsFile(contacts);
  return entry;
}

export async function deleteContact(id) {
  const cleanId = String(id || '').trim();
  if (!cleanId) return false;
  const contacts = await readContactsFile();
  const next = contacts.filter((c) => c.id !== cleanId);
  if (next.length === contacts.length) return false;
  await writeContactsFile(next);
  return true;
}
