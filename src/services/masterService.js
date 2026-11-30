import { getStoredItem, setStoredItem, STORAGE_KEYS, seedInitialData } from './mockStorage';
import { INITIAL_MASTERS } from '../utils/constants';

seedInitialData();

/**
 * Universal text extractor for master entries across all schema variations
 */
export const extractMasterValue = (item) => {
  if (!item) return '';
  if (typeof item === 'string') return item.trim();
  return String(
    item.name ||
    item.vehicleNo ||
    item.ownerName ||
    item.driverName ||
    item.transporterName ||
    item.station ||
    item.consignorName ||
    item.consigneeName ||
    item.value ||
    item.label ||
    ''
  ).trim();
};

export const getMasters = () => {
  const data = getStoredItem(STORAGE_KEYS.MASTERS, INITIAL_MASTERS);
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { ...INITIAL_MASTERS };
  }
  return { ...INITIAL_MASTERS, ...data };
};

export const addMasterItem = (category, item) => {
  const masters = getMasters();
  if (!masters[category]) masters[category] = [];

  const rawVal = extractMasterValue(item);
  const cleanVal = String(rawVal).trim();
  if (!cleanVal || cleanVal.length < 2 || cleanVal === '-' || cleanVal === '...') {
    return null;
  }

  // Deduplicate case-insensitively if already present
  const existing = masters[category].find((m) => {
    const existingVal = extractMasterValue(m);
    return existingVal.toLowerCase() === cleanVal.toLowerCase();
  });
  if (existing) {
    return existing;
  }

  const upperVal = cleanVal.toUpperCase();
  const newItem = {
    ...(typeof item === 'object' && item !== null ? item : {}),
    id: `${category.slice(0, 2)}-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
    name: upperVal,
    active: true,
  };

  if (category === 'vehicles') {
    newItem.vehicleNo = upperVal;
    if (!newItem.type) newItem.type = 'Own';
    if (!newItem.capacity) newItem.capacity = '10 Ton';
  } else if (category === 'owners') {
    newItem.ownerName = upperVal;
  } else if (category === 'stations') {
    if (!newItem.state) newItem.state = 'MH';
  }

  masters[category].push(newItem);
  setStoredItem(STORAGE_KEYS.MASTERS, masters);
  return newItem;
};

export const ensureMasterItem = (category, valOrObj) => {
  if (!category || !valOrObj) return null;

  const rawVal = extractMasterValue(valOrObj);
  const cleanName = String(rawVal).trim();
  if (!cleanName || cleanName === '...' || cleanName === '-' || cleanName.length < 2) {
    return null;
  }

  const masters = getMasters();
  if (!masters[category]) masters[category] = [];

  // Check case-insensitive if it already exists
  const existing = masters[category].find((item) => {
    const itemVal = extractMasterValue(item);
    return itemVal.toLowerCase() === cleanName.toLowerCase();
  });

  if (existing) {
    return null; // Return null so callers know no new item was added
  }

  const upperVal = cleanName.toUpperCase();
  let newItem = typeof valOrObj === 'object' && valOrObj !== null ? { ...valOrObj } : {};

  newItem = {
    ...newItem,
    id: `${category.slice(0, 2)}-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
    name: upperVal,
    active: true,
  };

  if (category === 'vehicles') {
    newItem.vehicleNo = upperVal;
    if (!newItem.type) newItem.type = 'Own';
    if (!newItem.capacity) newItem.capacity = '10 Ton';
  } else if (category === 'owners') {
    newItem.ownerName = upperVal;
  } else if (category === 'stations') {
    if (!newItem.state) newItem.state = 'MH';
  }

  masters[category].push(newItem);
  setStoredItem(STORAGE_KEYS.MASTERS, masters);
  return newItem;
};

export const ensureMultipleMasterItems = (entries = []) => {
  if (!entries || !entries.length) return false;

  const masters = getMasters();
  let changed = false;

  entries.forEach(({ category, value, extra = {} }) => {
    if (!category || !value) return;

    const rawVal = extractMasterValue(value);
    const cleanName = String(rawVal).trim();
    if (!cleanName || cleanName === '...' || cleanName === '-' || cleanName.length < 2) {
      return;
    }

    if (!masters[category]) masters[category] = [];

    const exists = masters[category].some((item) => {
      const itemVal = extractMasterValue(item);
      return itemVal.toLowerCase() === cleanName.toLowerCase();
    });

    if (!exists) {
      const upperVal = cleanName.toUpperCase();
      let newItem = {
        ...extra,
        id: `${category.slice(0, 2)}-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        name: upperVal,
        active: true,
      };

      if (category === 'vehicles') {
        newItem.vehicleNo = upperVal;
        if (!newItem.type) newItem.type = 'Own';
        if (!newItem.capacity) newItem.capacity = '10 Ton';
      } else if (category === 'owners') {
        newItem.ownerName = upperVal;
      } else if (category === 'stations') {
        if (!newItem.state) newItem.state = 'MH';
      }

      masters[category].push(newItem);
      changed = true;
    }
  });

  if (changed) {
    setStoredItem(STORAGE_KEYS.MASTERS, masters);
  }
  return changed;
};

export const updateMasterItem = (category, id, updatedFields) => {
  const masters = getMasters();
  if (!masters[category]) return null;

  masters[category] = masters[category].map((item) =>
    item.id === id ? { ...item, ...updatedFields } : item
  );
  setStoredItem(STORAGE_KEYS.MASTERS, masters);
  return true;
};

export const deleteMasterItem = (category, id) => {
  const masters = getMasters();
  if (!masters[category]) return null;

  masters[category] = masters[category].filter((item) => item.id !== id);
  setStoredItem(STORAGE_KEYS.MASTERS, masters);
  return true;
};

/**
 * Clean & Deduplicate all Master lists:
 * 1. Removes empty, placeholder ('-', '...'), and invalid entries.
 * 2. Merges exact duplicate entries (case-insensitive), preserving the one with the most metadata.
 * 3. Prunes accidental partial prefix fragments caused by earlier auto-saves (e.g. 'BHARAT F', 'BHARAT FU', 'BHARAT FUR')
 *    when a complete full name ('BHARAT FURNITURE MFG CO') exists and the fragment was cut off mid-word without extra details.
 */
export const cleanAndDeduplicateMasters = () => {
  const masters = getMasters();
  let anyChange = false;
  const categories = Object.keys(INITIAL_MASTERS);

  categories.forEach((cat) => {
    const list = masters[cat];
    if (!Array.isArray(list) || list.length === 0) return;

    // 1. Filter out empty, placeholder, or invalid entries
    const validItems = list.filter((item) => {
      const val = extractMasterValue(item);
      return val && val !== '...' && val !== '-' && val.length >= 2;
    });

    // 2. Exact case-insensitive deduplication
    // Keep the entry with the most metadata
    const map = new Map();
    validItems.forEach((item) => {
      const val = extractMasterValue(item).toUpperCase();
      if (!map.has(val)) {
        map.set(val, item);
      } else {
        const existing = map.get(val);
        const existingFields = Object.keys(existing).length;
        const currentFields = Object.keys(item).length;
        if (currentFields > existingFields) {
          map.set(val, item);
        }
      }
    });

    const deduped = Array.from(map.values());

    // 3. Prune incomplete prefix typos where a complete entry exists
    // (e.g. "BHARAT FUR", "BHARAT FU", "BHARAT F", "BHARAT PL" when "BHARAT FURNITURE MFG CO" or "BHARAT PLASTICS" exists)
    const pruned = deduped.filter((item) => {
      const name = extractMasterValue(item).toUpperCase();
      const hasExtraData = Boolean(
        item.phone || item.licenseNo || item.address || item.city || item.state || item.capacity
      );
      if (hasExtraData) return true; // Keep items with explicit user metadata

      const isPartialPrefix = deduped.some((other) => {
        const otherName = extractMasterValue(other).toUpperCase();
        if (otherName === name || otherName.length <= name.length) return false;
        // Check if otherName starts with name AND the next char in otherName is NOT a space
        // (meaning name was cut off mid-word, e.g. "BHARAT FUR" vs "BHARAT FURNITURE...")
        return (
          otherName.startsWith(name) &&
          otherName.charAt(name.length) !== ' '
        );
      });

      return !isPartialPrefix;
    });

    if (pruned.length !== list.length) {
      masters[cat] = pruned;
      anyChange = true;
    }
  });

  if (anyChange) {
    setStoredItem(STORAGE_KEYS.MASTERS, masters);
  }
  return { changed: anyChange, masters };
};
