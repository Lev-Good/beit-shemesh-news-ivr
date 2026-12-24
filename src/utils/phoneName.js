'use strict';
// מספר הטלפון כפי שהוא נכנס לשם קובץ. מחזיר '' כשהמספר חסוי או לא ידוע.
function phoneForFileName(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  return digits.length >= 7 ? digits : '';
}
function withPhone(phone, id) {
  const digits = phoneForFileName(phone);
  return digits ? `${digits}_${id}` : id;
}
module.exports = { phoneForFileName, withPhone };
