import React, { useState, useRef, useEffect, useMemo, forwardRef } from 'react';
import { ChevronDown, Check, Plus } from 'lucide-react';
import { useApp } from '../../context/AppContext';

const FIELD_TO_MASTER_CATEGORY = {
  transporterName: 'transporters',
  transporter: 'transporters',
  fromStation: 'stations',
  originStation: 'stations',
  from: 'stations',
  destinationStation: 'stations',
  station: 'stations',
  ctTo: 'stations',
  vehicleNo: 'vehicles',
  vehicle: 'vehicles',
  driverName: 'drivers',
  driver: 'drivers',
  ownerName: 'owners',
  vehicleOwner: 'owners',
  owner: 'owners',
  consignorName: 'consignors',
  consignor: 'consignors',
  consigneeName: 'consignees',
  consignee: 'consignees',
  deliveryPersonName: 'deliveryPersons',
  deliveryPerson: 'deliveryPersons',
  category: 'expenseCategories',
  expenseCategory: 'expenseCategories',
};

/**
 * EditableCombobox Component
 * Allows users to either:
 * 1. Type any custom manual text directly into the input.
 * 2. Click the dropdown arrow or press down arrow to select from existing master options.
 * 3. Explicitly save custom values into Masters via the "+" button or "Save to Masters" banner.
 *    (Never auto-saves on blur/tab to avoid polluting the dropdown with partial text/typos).
 */
export const EditableCombobox = forwardRef(
  (
    {
      inputRef,
      name,
      value = '',
      onChange,
      onBlur,
      options = [],
      placeholder = '',
      className = '',
      containerClassName = '',
      onKeyDown,
      disabled = false,
      required = false,
      uppercase = true,
      autoFocus = false,
      title = '',
      masterCategory,
      autoSaveMaster: _autoSaveMaster = false,
    },
    ref
  ) => {
    const [isOpen, setIsOpen] = useState(false);
    const [highlightedIndex, setHighlightedIndex] = useState(-1);
    const containerRef = useRef(null);
    const internalInputRef = useRef(null);

    const appCtx = useApp();

    const resolvedCategory = masterCategory || (name ? FIELD_TO_MASTER_CATEGORY[name] : null);

    // Merge external ref and inputRef prop with internalInputRef
    const setRefs = (el) => {
      internalInputRef.current = el;
      if (typeof ref === 'function') {
        ref(el);
      } else if (ref) {
        ref.current = el;
      }
      if (typeof inputRef === 'function') {
        inputRef(el);
      } else if (inputRef) {
        inputRef.current = el;
      }
    };

    // Normalize options into consistent { key, value, label } format with strict deduplication
    const normalizedOptions = useMemo(() => {
      if (!options || !Array.isArray(options)) return [];
      const seen = new Set();
      const result = [];

      options.forEach((opt, idx) => {
        if (!opt) return;
        let val = '';
        if (typeof opt === 'string') {
          val = opt;
        } else if (typeof opt === 'object') {
          val =
            opt.name ||
            opt.vehicleNo ||
            opt.ownerName ||
            opt.driverName ||
            opt.transporterName ||
            opt.station ||
            opt.consignorName ||
            opt.consigneeName ||
            opt.value ||
            opt.label ||
            '';
        }
        const cleanVal = String(val || '').trim();
        const normKey = cleanVal.toLowerCase();
        if (cleanVal && !seen.has(normKey)) {
          seen.add(normKey);
          result.push({
            key: (typeof opt === 'object' && opt?.id) ? opt.id : `${normKey}-${idx}`,
            value: cleanVal,
            label: (typeof opt === 'object' && opt?.label) ? opt.label : cleanVal,
          });
        }
      });

      return result;
    }, [options]);

    // Filter options based on typed input
    const filteredOptions = useMemo(() => {
      const query = String(value ?? '').trim().toLowerCase();
      if (!query) return normalizedOptions;

      // Filter matches
      const matches = normalizedOptions.filter((opt) =>
        opt.value.toLowerCase().includes(query)
      );

      return matches;
    }, [normalizedOptions, value]);

    // Check if the current value is a new custom master item
    const trimmedValue = String(value || '').trim();
    const hasExactMatch = useMemo(() => {
      if (!trimmedValue) return false;
      return normalizedOptions.some(
        (opt) => opt.value.trim().toLowerCase() === trimmedValue.toLowerCase()
      );
    }, [normalizedOptions, trimmedValue]);

    const isCustomValue = Boolean(
      trimmedValue.length >= 2 && !hasExactMatch && resolvedCategory
    );

    // Explicitly save value into Master directory ONLY when user clicks the save banner
    const handleExplicitSave = (valToSave = value) => {
      if (!resolvedCategory || !appCtx?.handleEnsureMasterItem) return;
      const clean = String(valToSave || '').trim();
      if (!clean || clean === '...' || clean === '-' || clean.length < 2) return;

      const exists = normalizedOptions.some(
        (opt) => opt.value.trim().toLowerCase() === clean.toLowerCase()
      );
      if (!exists) {
        appCtx.handleEnsureMasterItem(resolvedCategory, clean);
      }
    };

    // Handle outside click to close dropdown without auto-saving
    useEffect(() => {
      const handleOutsideClick = (e) => {
        if (containerRef.current && !containerRef.current.contains(e.target)) {
          if (isOpen) {
            setIsOpen(false);
            setHighlightedIndex(-1);
          }
        }
      };

      if (isOpen) {
        document.addEventListener('mousedown', handleOutsideClick);
        document.addEventListener('touchstart', handleOutsideClick);
      }
      return () => {
        document.removeEventListener('mousedown', handleOutsideClick);
        document.removeEventListener('touchstart', handleOutsideClick);
      };
    }, [isOpen]);

    // Propagate change
    const triggerChange = (newVal) => {
      const finalVal = uppercase ? String(newVal).toUpperCase() : newVal;
      if (onChange) {
        const syntheticEvent = {
          target: {
            name,
            value: finalVal,
          },
          currentTarget: {
            name,
            value: finalVal,
          },
        };
        onChange(syntheticEvent, finalVal);
      }
    };

    const handleSelectOption = (optVal) => {
      triggerChange(optVal);
      setIsOpen(false);
      setHighlightedIndex(-1);
      if (internalInputRef.current) {
        internalInputRef.current.focus();
      }
    };

    const handleInputChange = (e) => {
      const rawVal = e.target.value;
      triggerChange(rawVal);
      if (!isOpen) setIsOpen(true);
      setHighlightedIndex(-1);
    };

    const handleInputBlur = (e) => {
      // NOTE: We do NOT auto-save on blur.
      // Auto-saving on blur creates accidental partial entries and duplicates while typing.
      if (onBlur) {
        onBlur(e);
      }
    };

    const handleInputKeyDown = (e) => {
      if (disabled) return;

      if (e.key === 'ArrowDown') {
        if (!isOpen) {
          e.preventDefault();
          setIsOpen(true);
          setHighlightedIndex(0);
          return;
        } else {
          e.preventDefault();
          setHighlightedIndex((prev) =>
            prev < filteredOptions.length - 1 ? prev + 1 : 0
          );
          return;
        }
      }

      if (e.key === 'ArrowUp') {
        if (isOpen) {
          e.preventDefault();
          setHighlightedIndex((prev) =>
            prev > 0 ? prev - 1 : filteredOptions.length - 1
          );
          return;
        }
      }

      if (e.key === 'Escape') {
        if (isOpen) {
          e.preventDefault();
          setIsOpen(false);
          setHighlightedIndex(-1);
          return;
        }
      }

      // Enter or forward Tab key navigation
      if (e.key === 'Enter' || (e.key === 'Tab' && !e.shiftKey)) {
        if (isOpen && highlightedIndex >= 0 && filteredOptions[highlightedIndex]) {
          triggerChange(filteredOptions[highlightedIndex].value);
        }
        setIsOpen(false);
        setHighlightedIndex(-1);
        if (onKeyDown) {
          onKeyDown(e);
        }
        return;
      }

      // Shift+Tab backward navigation
      if (e.key === 'Tab' && e.shiftKey) {
        setIsOpen(false);
        setHighlightedIndex(-1);
        if (onKeyDown) {
          onKeyDown(e);
        }
        return;
      }

      // Delegate to external onKeyDown
      if (onKeyDown) {
        onKeyDown(e);
      }
    };

    return (
      <div
        ref={containerRef}
        className={`relative flex-1 min-w-0 ${containerClassName}`}
      >
        <div className="relative flex items-center min-w-0">
          <input
            ref={setRefs}
            type="text"
            name={name}
            value={value || ''}
            onChange={handleInputChange}
            onBlur={handleInputBlur}
            onKeyDown={handleInputKeyDown}
            onFocus={() => {
              // Open dropdown on focus for easy discovery
              setIsOpen(true);
            }}
            placeholder={placeholder}
            disabled={disabled}
            required={required}
            autoFocus={autoFocus}
            title={title}
            autoComplete="off"
            className={`w-full pr-7 ${
              uppercase ? 'uppercase' : ''
            } ${className}`}
          />

          {/* Dropdown Toggle Chevron */}
          <button
            type="button"
            tabIndex={-1}
            onClick={() => {
              if (disabled) return;
              setIsOpen((prev) => !prev);
              if (internalInputRef.current) {
                internalInputRef.current.focus();
              }
            }}
            className="absolute right-1.5 p-1 text-slate-400 hover:text-slate-700 rounded transition-colors cursor-pointer"
            title="Toggle choices dropdown"
          >
            <ChevronDown
              className={`w-3.5 h-3.5 transition-transform duration-150 ${
                isOpen ? 'rotate-180 text-[#3956D4]' : ''
              }`}
            />
          </button>
        </div>

        {/* Dropdown Menu */}
        {isOpen && (
          <div className="absolute left-0 z-50 mt-1 max-h-56 w-full min-w-[200px] overflow-y-auto rounded-xl bg-white border border-[#E1E5EE] shadow-xl py-1 text-xs">
            {/* Actionable Save Banner if typing a new custom master */}
            {isCustomValue && (
              <div
                onMouseDown={(e) => {
                  e.preventDefault(); // Prevent blur before click executes
                  handleExplicitSave(trimmedValue);
                  setIsOpen(false);
                  if (internalInputRef.current) {
                    internalInputRef.current.focus();
                  }
                }}
                className="px-3 py-2 flex items-center justify-between cursor-pointer bg-[#3956D4]/10 hover:bg-[#3956D4]/20 text-[#061944] border-b border-[#E1E5EE] transition-colors"
                title={`Click to add "${uppercase ? trimmedValue.toUpperCase() : trimmedValue}" to Master records`}
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <Plus className="w-3.5 h-3.5 text-[#3956D4] shrink-0" />
                  <span className="font-bold text-xs truncate">
                    Save &ldquo;{uppercase ? trimmedValue.toUpperCase() : trimmedValue}&rdquo; to Masters
                  </span>
                </div>
                <span className="text-[9px] font-black tracking-wider uppercase bg-[#3956D4]/20 text-[#3956D4] px-1.5 py-0.5 rounded shrink-0 ml-1">
                  NEW MASTER
                </span>
              </div>
            )}

            {filteredOptions.length > 0 ? (
              <>
                {filteredOptions.slice(0, 60).map((opt, idx) => {
                  const isSelected =
                    String(opt.value).trim().toLowerCase() ===
                    String(value || '').trim().toLowerCase();
                  const isHighlighted = idx === highlightedIndex;

                  return (
                    <div
                      key={opt.key || idx}
                      onMouseEnter={() => setHighlightedIndex(idx)}
                      onClick={() => handleSelectOption(opt.value)}
                      className={`px-3 py-2 flex items-center justify-between cursor-pointer transition-colors ${
                        isHighlighted
                          ? 'bg-[#3956D4]/15 text-[#061944] font-extrabold'
                          : isSelected
                          ? 'bg-[#3956D4]/10 text-[#3956D4] font-bold'
                          : 'text-[#2D3661] hover:bg-[#F6F7F9]'
                      }`}
                    >
                      <span className="truncate">{opt.label}</span>
                      {isSelected && (
                        <Check className="w-3.5 h-3.5 text-[#3956D4] ml-2 shrink-0" />
                      )}
                    </div>
                  );
                })}
                {filteredOptions.length > 60 && (
                  <div className="px-3 py-1.5 text-[10px] text-slate-400 font-semibold border-t border-slate-100 bg-slate-50">
                    Showing 60 of {filteredOptions.length} — type to filter
                  </div>
                )}
              </>
            ) : isCustomValue ? (
              <div className="px-3 py-2 text-slate-500 font-medium text-[11px] bg-[#F6F7F9] flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-blue-500 shrink-0" />
                <span>
                  Click &ldquo;Save to Masters&rdquo; above or &ldquo;+&rdquo; button to add as Master
                </span>
              </div>
            ) : (
              <div className="px-3 py-2 text-slate-400 italic text-[11px]">
                No matching option (typing custom value)
              </div>
            )}
          </div>
        )}
      </div>
    );
  }
);

EditableCombobox.displayName = 'EditableCombobox';
