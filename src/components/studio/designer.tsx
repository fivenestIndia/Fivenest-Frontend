import React, { useState, useEffect, useRef } from 'react';
import { Upload, Paintbrush, Layers, FolderArchive, ZoomIn, ZoomOut, ChevronDown, ChevronUp, AlignLeft, AlignCenter, AlignRight, Trash2, Shirt, Plus, Maximize2, Camera, Sparkles, Check, Image as ImageIcon, RotateCcw, RefreshCw, Palette, Eye, EyeOff, ArrowUp, ArrowLeft, ArrowRight } from 'lucide-react';
import type { OrderMetadata } from './orderEntry';
import { ThreeDPreview, type ThreeDPreviewHandle, generatePresentationBoard } from './ThreeDPreview';
import { defaultSizes } from './sizesDb';
import { toast } from 'sonner';

import { ToolBox, CorelTool } from './coreldraw/ToolBox';
import { MenuBar } from './coreldraw/MenuBar';
import { PropertyBar } from './coreldraw/PropertyBar';
import { ColorPalette } from './coreldraw/ColorPalette';
import { StatusBar } from './coreldraw/StatusBar';
import { ShortcutsModal } from './coreldraw/ShortcutsModal';
import { GradientEditorModal } from './coreldraw/GradientEditorModal';
import { TextSpecificationModal } from './coreldraw/TextSpecificationModal';
import ArtboardFillModal from './ArtboardFillModal';
import { RULER_UNITS, DEFAULT_STUDIO_FONTS, type RulerUnit } from './rulerUnits';
import { 
  processAndRegisterUploadedFont, 
  loadFontBinaryIntoBrowser, 
  dataUrlToArrayBuffer,
  isLegacyIndicFont,
  resolveCanvasDisplayText,
  shouldPreserveShapedTextRun,
  splitCanvasGraphemes,
} from '../../lib/fontLoader';
import {
  type DesignPresetItem,
  FACTORY_PRESETS,
  MAX_CLOUD_PRESETS,
  formatTimeRemaining,
  isPresetValid,
  getLocalPresets,
  savePresetToIndexedDB,
  deletePresetFromIndexedDB,
  fetchCloudPresets,
  savePresetsToCloud,
  downloadPresetsFile,
  parsePresetsJSON
} from '../../lib/presetsSyncService';

export * from './defaultDesignConfig';
import {
  defaultDesignConfig,
  sampleImageEdgeColor,
  type StrokeConfig,
  type TextConfig,
  type LogoConfig,
  type GradientStopItem,
  type PanelConfig,
  type TrimPartConfig,
  type TrimConfig,
  type CollarStripe,
  type CollarConfig,
  type ArtDesignConfig,
} from './defaultDesignConfig';

export const getEffectiveStrokes = (conf?: Partial<TextConfig> | null): StrokeConfig[] => {
  if (!conf) return [];
  const baseStroke: StrokeConfig = {
    color: conf.strokeColor || '#000000',
    width: typeof conf.strokeWidth === 'number' ? conf.strokeWidth : 0,
    type: conf.strokeType || 'solid',
    gradientColor1: conf.strokeGradientColor1 || conf.strokeColor || '#000000',
    gradientColor2: conf.strokeGradientColor2 || '#ffffff',
    gradientStops: (conf.strokeGradientStops && conf.strokeGradientStops.length >= 2)
      ? conf.strokeGradientStops
      : [conf.strokeGradientColor1 || conf.strokeColor || '#000000', conf.strokeGradientColor2 || '#ffffff'],
    gradientDirection: conf.strokeGradientDirection || 'vertical',
  };

  const extra = Array.isArray(conf.extraStrokes) ? conf.extraStrokes : [];
  return [baseStroke, ...extra];
};

export const getStrokeFillStyle = (
  ctx: CanvasRenderingContext2D,
  stroke: StrokeConfig,
  boundsW: number,
  boundsH: number,
  fallbackColor: string = '#000000'
): string | CanvasGradient => {
  if (stroke.type === 'gradient') {
    const stops = (stroke.gradientStops && stroke.gradientStops.length >= 2)
      ? stroke.gradientStops
      : [stroke.gradientColor1 || stroke.color || '#000000', stroke.gradientColor2 || '#ffffff'];
    const dir = stroke.gradientDirection || 'vertical';
    let grad: CanvasGradient;

    if (dir === 'horizontal') {
      grad = ctx.createLinearGradient(-boundsW / 2, 0, boundsW / 2, 0);
    } else if (dir === 'radial') {
      grad = ctx.createRadialGradient(0, 0, 2, 0, 0, Math.max(boundsW / 2, boundsH));
    } else if (dir === 'diagonal') {
      grad = ctx.createLinearGradient(-boundsW / 2, -boundsH / 2, boundsW / 2, boundsH / 2);
    } else {
      // vertical
      grad = ctx.createLinearGradient(0, -boundsH / 2, 0, boundsH / 2);
    }

    stops.forEach((col, idx) => {
      const offset = idx / Math.max(1, stops.length - 1);
      grad.addColorStop(offset, col);
    });
    return grad;
  }
  return stroke.color || fallbackColor;
};

interface DesignerProps {
  designConfig: ArtDesignConfig;
  onDesignConfigChange: (config: ArtDesignConfig) => void;
  metadata?: OrderMetadata;
  currentUser?: { email: string; name: string; balance: number; id?: string } | null;
}

interface StrokeControlsManagerProps {
  label: string;
  config: TextConfig;
  targetKey: 'name' | 'number';
  onUpdate: (fields: Partial<TextConfig>) => void;
  onOpenGradientModal: (targetId: string) => void;
}

const StrokeControlsManager: React.FC<StrokeControlsManagerProps> = ({
  label,
  config,
  targetKey,
  onUpdate,
  onOpenGradientModal
}) => {
  const strokes = getEffectiveStrokes(config);

  const handleAddStroke = () => {
    const currentExtra = Array.isArray(config.extraStrokes) ? [...config.extraStrokes] : [];
    const newStroke: StrokeConfig = {
      color: currentExtra.length % 2 === 0 ? '#ffffff' : '#000000',
      width: 2.5,
      type: 'solid',
      gradientColor1: '#00e5ff',
      gradientColor2: '#ff0055',
      gradientStops: ['#00e5ff', '#ff0055'],
      gradientDirection: 'vertical'
    };
    onUpdate({ extraStrokes: [...currentExtra, newStroke] });
  };

  const handleUpdateStroke = (index: number, updates: Partial<StrokeConfig>) => {
    if (index === 0) {
      const mapped: Partial<TextConfig> = {};
      if (updates.color !== undefined) mapped.strokeColor = updates.color;
      if (updates.width !== undefined) mapped.strokeWidth = updates.width;
      if (updates.type !== undefined) mapped.strokeType = updates.type;
      if (updates.gradientColor1 !== undefined) mapped.strokeGradientColor1 = updates.gradientColor1;
      if (updates.gradientColor2 !== undefined) mapped.strokeGradientColor2 = updates.gradientColor2;
      if (updates.gradientStops !== undefined) mapped.strokeGradientStops = updates.gradientStops;
      if (updates.gradientDirection !== undefined) mapped.strokeGradientDirection = updates.gradientDirection;
      onUpdate(mapped);
    } else {
      const currentExtra = [...(config.extraStrokes || [])];
      const extraIdx = index - 1;
      if (currentExtra[extraIdx]) {
        currentExtra[extraIdx] = { ...currentExtra[extraIdx], ...updates };
        onUpdate({ extraStrokes: currentExtra });
      }
    }
  };

  const handleRemoveStroke = (index: number) => {
    if (index > 0) {
      const currentExtra = [...(config.extraStrokes || [])];
      const updatedExtra = currentExtra.filter((_, i) => i !== index - 1);
      onUpdate({ extraStrokes: updatedExtra });
    }
  };

  return (
    <div style={{ background: 'rgba(255,255,255,0.03)', padding: '10px', borderRadius: '6px', border: '1px solid var(--border-light)', marginTop: '6px' }}>
      {/* Header bar with Small Icon next to Stroke to Add more Stroke */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
          <label className="form-label" style={{ fontSize: '11px', margin: 0, fontWeight: 'bold', color: 'var(--color-primary)' }}>
            {label}:
          </label>
          {strokes.length > 1 && (
            <span style={{ fontSize: '9px', fontWeight: '800', background: 'rgba(228,87,46,0.15)', color: '#E4572E', padding: '1px 5px', borderRadius: '4px' }}>
              {strokes.length} Layers
            </span>
          )}
        </div>

        {/* Small Icon button only next to Stroke to Add more Stroke */}
        <button
          type="button"
          onClick={handleAddStroke}
          title="Add another stroke outline layer"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '3px',
            padding: '2px 7px',
            fontSize: '10px',
            fontWeight: '700',
            borderRadius: '4px',
            background: 'rgba(228, 87, 46, 0.12)',
            color: '#E4572E',
            border: '1px solid rgba(228, 87, 46, 0.35)',
            cursor: 'pointer',
            transition: 'all 0.15s ease'
          }}
        >
          <Plus size={11} /> Add Stroke
        </button>
      </div>

      {/* Stroke Position: Outside (Standard) vs Inside vs Center */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px', padding: '6px 8px', background: 'rgba(255,255,255,0.03)', borderRadius: '5px', border: '1px solid var(--border-light)' }}>
        <span style={{ fontSize: '10px', fontWeight: '700', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
          Stroke Alignment:
        </span>
        <div style={{ display: 'flex', gap: '3px', background: 'rgba(0,0,0,0.2)', padding: '2px', borderRadius: '4px' }}>
          <button
            type="button"
            onClick={() => onUpdate({ strokePosition: 'outside' })}
            style={{
              padding: '2px 8px',
              fontSize: '10px',
              fontWeight: '700',
              borderRadius: '3px',
              border: 'none',
              background: (!config.strokePosition || config.strokePosition === 'outside') ? 'var(--color-primary)' : 'transparent',
              color: (!config.strokePosition || config.strokePosition === 'outside') ? '#fff' : 'var(--text-muted)',
              cursor: 'pointer'
            }}
            title="Align Stroke to Outside (Stroke expands outward, keeping original font fill intact)"
          >
            Outside
          </button>
          <button
            type="button"
            onClick={() => onUpdate({ strokePosition: 'inside' })}
            style={{
              padding: '2px 8px',
              fontSize: '10px',
              fontWeight: '700',
              borderRadius: '3px',
              border: 'none',
              background: config.strokePosition === 'inside' ? 'var(--color-primary)' : 'transparent',
              color: config.strokePosition === 'inside' ? '#fff' : 'var(--text-muted)',
              cursor: 'pointer'
            }}
            title="Align Stroke to Inside (Stroke drawn inside text boundary)"
          >
            Inside
          </button>
          <button
            type="button"
            onClick={() => onUpdate({ strokePosition: 'center' })}
            style={{
              padding: '2px 8px',
              fontSize: '10px',
              fontWeight: '700',
              borderRadius: '3px',
              border: 'none',
              background: config.strokePosition === 'center' ? 'var(--color-primary)' : 'transparent',
              color: config.strokePosition === 'center' ? '#fff' : 'var(--text-muted)',
              cursor: 'pointer'
            }}
            title="Align Stroke to Center (Half inside, half outside)"
          >
            Center
          </button>
        </div>
      </div>

      {/* List of Strokes */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
        {strokes.map((stroke, idx) => {
          const isGradient = stroke.type === 'gradient';
          const stops = (stroke.gradientStops && stroke.gradientStops.length >= 2)
            ? stroke.gradientStops
            : [stroke.gradientColor1 || stroke.color || '#00e5ff', stroke.gradientColor2 || '#ff0055'];
          const dir = stroke.gradientDirection || 'vertical';
          const gradAngle = dir === 'horizontal' ? '90deg' : dir === 'diagonal' ? '135deg' : dir === 'radial' ? '90deg' : '180deg';
          const previewBg = dir === 'radial'
            ? `radial-gradient(circle, ${stops.join(', ')})`
            : `linear-gradient(${gradAngle}, ${stops.join(', ')})`;

          return (
            <div 
              key={idx}
              style={{
                background: 'rgba(0, 0, 0, 0.22)',
                border: '1px solid rgba(255,255,255,0.08)',
                borderRadius: '6px',
                padding: '8px',
                display: 'flex',
                flexDirection: 'column',
                gap: '6px'
              }}
            >
              {/* Layer Title & Controls */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: '10px', fontWeight: '800', color: idx === 0 ? 'var(--color-primary)' : '#94a3b8' }}>
                  {idx === 0 ? 'Stroke 1 (Inner)' : `Stroke ${idx + 1} (Outer)`}
                </span>

                <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                  {/* Solid vs Gradient Switcher */}
                  <div style={{ display: 'flex', background: 'rgba(255,255,255,0.06)', borderRadius: '4px', padding: '1px' }}>
                    <button
                      type="button"
                      onClick={() => handleUpdateStroke(idx, { type: 'solid' })}
                      style={{
                        padding: '1px 6px',
                        fontSize: '9px',
                        fontWeight: '700',
                        borderRadius: '3px',
                        border: 'none',
                        background: !isGradient ? '#E4572E' : 'transparent',
                        color: !isGradient ? '#ffffff' : 'var(--text-muted)',
                        cursor: 'pointer'
                      }}
                    >
                      Solid
                    </button>
                    <button
                      type="button"
                      onClick={() => handleUpdateStroke(idx, { 
                        type: 'gradient',
                        gradientColor1: stroke.gradientColor1 || stroke.color || '#00e5ff',
                        gradientColor2: stroke.gradientColor2 || '#ff0055',
                        gradientStops: stops
                      })}
                      style={{
                        padding: '1px 6px',
                        fontSize: '9px',
                        fontWeight: '700',
                        borderRadius: '3px',
                        border: 'none',
                        background: isGradient ? '#E4572E' : 'transparent',
                        color: isGradient ? '#ffffff' : 'var(--text-muted)',
                        cursor: 'pointer'
                      }}
                    >
                      Gradient
                    </button>
                  </div>

                  {/* Remove Button for Extra Stroke */}
                  {idx > 0 && (
                    <button
                      type="button"
                      onClick={() => handleRemoveStroke(idx)}
                      title="Remove this stroke outline"
                      style={{
                        background: 'rgba(239, 68, 68, 0.15)',
                        border: 'none',
                        color: '#ef4444',
                        borderRadius: '3px',
                        padding: '1px 5px',
                        fontSize: '10px',
                        fontWeight: '900',
                        cursor: 'pointer',
                        lineHeight: 1
                      }}
                    >
                      ✕
                    </button>
                  )}
                </div>
              </div>

              {/* SOLID MODE */}
              {!isGradient ? (
                <div className="grid-2" style={{ gap: '8px' }}>
                  <div className="form-group" style={{ margin: 0 }}>
                    <label className="form-label" style={{ fontSize: '9px', marginBottom: '2px' }}>Color:</label>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                      <input 
                        type="color" 
                        value={stroke.color || '#000000'} 
                        onChange={(e) => handleUpdateStroke(idx, { color: e.target.value })}
                        style={{ border: 'none', background: 'none', width: '28px', height: '24px', cursor: 'pointer', padding: 0 }}
                      />
                      <input
                        type="text"
                        value={stroke.color || '#000000'}
                        onChange={(e) => handleUpdateStroke(idx, { color: e.target.value })}
                        style={{ flex: 1, height: '24px', fontSize: '10px', padding: '2px 4px', borderRadius: '4px', border: '1px solid var(--border-light)', background: 'rgba(255,255,255,0.05)', color: 'var(--text-primary)', fontFamily: 'monospace' }}
                      />
                    </div>
                  </div>
                  <div className="form-group" style={{ margin: 0 }}>
                    <label className="form-label" style={{ fontSize: '9px', marginBottom: '2px' }}>Width:</label>
                    <input 
                      type="number" 
                      step="0.1" 
                      min="0"
                      max="50"
                      className="form-input" 
                      value={stroke.width !== undefined ? Number(stroke.width.toFixed(1)) : 0}
                      onChange={(e) => {
                        const val = parseFloat(e.target.value);
                        handleUpdateStroke(idx, { width: isNaN(val) ? 0 : Math.max(0, Math.round(val * 10) / 10) });
                      }}
                      style={{ padding: '3px 6px', fontSize: '11px', height: '24px' }}
                    />
                  </div>
                </div>
              ) : (
                /* GRADIENT MODE */
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  {/* Direction & Width */}
                  <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                    <div style={{ flex: 1 }}>
                      <label className="form-label" style={{ fontSize: '9px', marginBottom: '2px' }}>Direction:</label>
                      <div style={{ display: 'flex', gap: '2px' }}>
                        {(['vertical', 'horizontal', 'diagonal', 'radial'] as const).map(d => (
                          <button 
                            key={d} 
                            type="button"
                            onClick={() => handleUpdateStroke(idx, { gradientDirection: d })}
                            style={{
                              flex: 1,
                              padding: '2px 0',
                              fontSize: '9px',
                              fontWeight: '700',
                              border: '1px solid var(--border-light)',
                              borderRadius: '3px',
                              background: dir === d ? '#E4572E' : 'rgba(255,255,255,0.04)',
                              color: dir === d ? '#ffffff' : 'var(--text-muted)',
                              cursor: 'pointer'
                            }}
                          >
                            {d === 'vertical' ? '↕' : d === 'horizontal' ? '↔' : d === 'diagonal' ? '⤡' : '◎'}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div style={{ width: '65px' }}>
                      <label className="form-label" style={{ fontSize: '9px', marginBottom: '2px' }}>Width:</label>
                      <input 
                        type="number" 
                        step="0.1" 
                        min="0"
                        max="50"
                        className="form-input" 
                        value={stroke.width !== undefined ? Number(stroke.width.toFixed(1)) : 0}
                        onChange={(e) => {
                          const val = parseFloat(e.target.value);
                          handleUpdateStroke(idx, { width: isNaN(val) ? 0 : Math.max(0, Math.round(val * 10) / 10) });
                        }}
                        style={{ padding: '3px 6px', fontSize: '11px', height: '22px' }}
                      />
                    </div>
                  </div>

                  {/* Gradient Preview Bar & Editor Modal Button */}
                  <div style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
                    <div 
                      style={{ 
                        flex: 1,
                        height: '18px', 
                        borderRadius: '4px', 
                        border: '1px solid rgba(255,255,255,0.15)',
                        background: previewBg,
                        cursor: 'pointer'
                      }}
                      onClick={() => onOpenGradientModal(`${targetKey}-stroke-${idx}`)}
                      title="Click to open Photoshop Gradient Editor"
                    />
                    <button
                      type="button"
                      onClick={() => onOpenGradientModal(`${targetKey}-stroke-${idx}`)}
                      title="Open full gradient editor"
                      style={{
                        padding: '2px 6px',
                        fontSize: '9px',
                        fontWeight: '700',
                        borderRadius: '3px',
                        background: 'rgba(228,87,46,0.12)',
                        border: '1px solid rgba(228,87,46,0.3)',
                        color: '#E4572E',
                        cursor: 'pointer',
                        whiteSpace: 'nowrap'
                      }}
                    >
                      🎨 Editor
                    </button>
                  </div>

                  {/* Color Stops */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span style={{ fontSize: '9px', color: 'var(--text-muted)', fontWeight: '700' }}>
                        Stops ({stops.length}):
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          const updated = [...stops, '#eab308'];
                          handleUpdateStroke(idx, {
                            gradientStops: updated,
                            gradientColor1: updated[0],
                            gradientColor2: updated[updated.length - 1]
                          });
                        }}
                        style={{
                          border: 'none',
                          background: 'none',
                          color: '#E4572E',
                          fontSize: '9px',
                          fontWeight: '800',
                          cursor: 'pointer',
                          padding: 0
                        }}
                      >
                        + Add Stop
                      </button>
                    </div>

                    <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', alignItems: 'center' }}>
                      {stops.map((color, sIdx) => (
                        <div key={sIdx} style={{ display: 'flex', alignItems: 'center', gap: '2px', background: 'rgba(255,255,255,0.04)', padding: '1px 3px', borderRadius: '3px', border: '1px solid var(--border-light)' }}>
                          <input 
                            type="color" 
                            value={color.startsWith('#') && color.length >= 4 ? color : '#00e5ff'}
                            onChange={(e) => {
                              const updated = [...stops];
                              updated[sIdx] = e.target.value;
                              handleUpdateStroke(idx, {
                                gradientStops: updated,
                                gradientColor1: updated[0],
                                gradientColor2: updated[updated.length - 1]
                              });
                            }}
                            style={{ width: '18px', height: '18px', border: 'none', background: 'transparent', cursor: 'pointer', padding: 0 }}
                          />
                          {stops.length > 2 && (
                            <button
                              type="button"
                              onClick={() => {
                                const updated = stops.filter((_, i) => i !== sIdx);
                                handleUpdateStroke(idx, {
                                  gradientStops: updated,
                                  gradientColor1: updated[0],
                                  gradientColor2: updated[updated.length - 1]
                                });
                              }}
                              style={{ border: 'none', background: 'none', color: '#ff4444', fontSize: '9px', cursor: 'pointer', padding: '0 2px' }}
                              title="Remove stop"
                            >
                              ✕
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};

export const Designer: React.FC<DesignerProps> = ({ designConfig, onDesignConfigChange, metadata, currentUser }) => {
  const [activeTab, setActiveTab] = useState<'front' | 'back' | 'dual' | 'collar' | 'sleeveLeft' | 'sleeveRight' | 'a4Print' | 'threeD'>('dual');
  const [dualActivePanel, setDualActivePanel] = useState<'front' | 'back' | 'collar' | 'sleeveLeft' | 'sleeveRight' | 'a4Print'>('front');
  const [previewName, setPreviewName] = useState<string>("FIVENEST");
  const [previewNumber, setPreviewNumber] = useState<string>("23");
  const [overlaySubTab, setOverlaySubTab] = useState<'name' | 'number' | 'logos' | 'sizeTag'>('name');
  const [customFonts, setCustomFonts] = useState<{name: string, url: string}[]>([]);
  const [previewSleeveType, setPreviewSleeveType] = useState<'half' | 'full'>('half');
  const [prefTrigger, setPrefTrigger] = useState<number>(0);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [isWindowDragging, setIsWindowDragging] = useState<boolean>(false);
  const [newGuideType, setNewGuideType] = useState<'vertical' | 'horizontal'>('vertical');
  const [newGuideValue, setNewGuideValue] = useState<string>("");

  const [customPresets, setCustomPresets] = useState<DesignPresetItem[]>([]);
  const [presetTab, setPresetTab] = useState<'my' | 'factory'>('my');
  const [newPresetName, setNewPresetName] = useState<string>("");
  const [isSavingPreset, setIsSavingPreset] = useState<boolean>(false);
  const [presetStatus, setPresetStatus] = useState<string | null>(null);
  const jsonFileInputRef = useRef<HTMLInputElement>(null);
  const [zoom, setZoom] = useState<number>(1);
  const [zKeyPressed, setZKeyPressed] = useState<boolean>(false);
  const [dragStart, setDragStart] = useState<{ x: number; y: number; zoom: number } | null>(null);
  const [spaceKeyPressed, setSpaceKeyPressed] = useState<boolean>(false);
  const [panOffset, setPanOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState<boolean>(false);
  const [altKeyPressed, setAltKeyPressed] = useState<boolean>(false);
  const [activeTextLayer, setActiveTextLayer] = useState<'name' | 'number' | null>(null);
  const [editArtworkMode, setEditArtworkMode] = useState<boolean>(false);
  const [artworkNudgeStep, setArtworkNudgeStep] = useState<number>(0.1);
  const [liveTextMetrics, setLiveTextMetrics] = useState<{
    w: number;
    h: number;
    x: number;
    y: number;
    layer?: 'name' | 'number' | 'sizeTag';
  }>({ w: 0, h: 0, x: 0, y: 0, layer: 'name' });
  const liveMetricsRef = useRef<{ w: number; h: number; x: number; y: number; layer: string }>({ w: 0, h: 0, x: 0, y: 0, layer: '' });
  const [isGradientModalOpen, setIsGradientModalOpen] = useState<boolean>(false);
  const [gradientModalTarget, setGradientModalTarget] = useState<string>('name');

  // Triple-click Artboard Fill & Gradients Modal State
  const [artboardFillModal, setArtboardFillModal] = useState<{
    isOpen: boolean;
    panelKey: 'front' | 'back' | 'collar' | 'sleeveLeft' | 'sleeveRight' | 'a4Print';
  }>({
    isOpen: false,
    panelKey: 'front'
  });
  const clickTrackerRef = useRef<{ panel: string; count: number; time: number }>({ panel: '', count: 0, time: 0 });
  const rightClickTrackerRef = useRef<{ panel: string; time: number }>({ panel: '', time: 0 });
  const lastRightClickActionTimeRef = useRef<number>(0);
  const doubleClickTimerRef = useRef<NodeJS.Timeout | null>(null);

  // 3D Viewport State
  const threeDRef = useRef<ThreeDPreviewHandle | null>(null);
  const [threeDBgColor, setThreeDBgColor] = useState<string>('#0a0a0f');
  const [threeDBgImageUrl, setThreeDBgImageUrl] = useState<string | null>('/backgrounds/studio_blue.jpg');
  const [threeDBgHue, setThreeDBgHue] = useState<number>(0);
  const [threeDBgSaturation, setThreeDBgSaturation] = useState<number>(100);
  const [threeDBgBrightness, setThreeDBgBrightness] = useState<number>(100);
  const [placketMode, setPlacketMode] = useState<'matchFront' | 'color'>('matchFront');
  const [trimActiveTab, setTrimActiveTab] = useState<'collar' | 'sleeveStripe' | 'button' | 'placket'>('collar');
  const [extractedPalette, setExtractedPalette] = useState<string[]>([]);
  const [isExportingMockup, setIsExportingMockup] = useState<boolean>(false);
  const [exportMockupStatus, setExportMockupStatus] = useState<string>('');
  const bgUploadInputRef = useRef<HTMLInputElement | null>(null);

  // Presentation Board branding & mobile/desktop format
  const [presentationBrandName, setPresentationBrandName] = useState<string>(() => {
    const saved = localStorage.getItem('fivenest_presentation_brand_name');
    if (saved) return saved;
    try {
      const u = localStorage.getItem('fivenest_active_user');
      if (u) {
        const parsed = JSON.parse(u);
        if (parsed.name) return parsed.name;
      }
    } catch {}
    return 'CUSTOM APPAREL';
  });
  const [presentationBrandLogo, setPresentationBrandLogo] = useState<string | null>(() => {
    return localStorage.getItem('fivenest_presentation_brand_logo') || null;
  });
  const [presentationFormat, setPresentationFormat] = useState<'mobile' | 'desktop'>('mobile');
  const [isAutoSpinning, setIsAutoSpinning] = useState<boolean>(false);
  const logoUploadInputRef = useRef<HTMLInputElement | null>(null);

  // Undo/Redo history stacks
  const [undoStack, setUndoStack] = useState<ArtDesignConfig[]>([]);
  const [redoStack, setRedoStack] = useState<ArtDesignConfig[]>([]);
  // Use refs so keyboard handler always calls latest version (no stale closure)
  const undoStackRef = useRef<ArtDesignConfig[]>([]);
  const redoStackRef = useRef<ArtDesignConfig[]>([]);
  const designConfigRef = useRef<ArtDesignConfig>(designConfig);
  useEffect(() => { undoStackRef.current = undoStack; }, [undoStack]);
  useEffect(() => { redoStackRef.current = redoStack; }, [redoStack]);
  useEffect(() => { designConfigRef.current = designConfig; }, [designConfig]);

  // Helper to clone designConfig safely without duplicating multi-megabyte base64 artwork strings
  const createSafeSnapshot = (cfg: ArtDesignConfig): ArtDesignConfig => {
    const clone: any = { ...cfg };
    const panels = ["front", "back", "sleeveLeft", "sleeveRight", "a4Print", "collar", "trim"];
    panels.forEach(p => {
      if (clone[p]) {
        clone[p] = { ...clone[p] };
        if (clone[p].nameConfig) clone[p].nameConfig = { ...clone[p].nameConfig };
        if (clone[p].numberConfig) clone[p].numberConfig = { ...clone[p].numberConfig };
        if (clone[p].sizeTagConfig) clone[p].sizeTagConfig = { ...clone[p].sizeTagConfig };
      }
    });
    return clone as ArtDesignConfig;
  };

  const undoDebounceTimerRef = useRef<any>(null);
  const pendingInitialSnapshotRef = useRef<ArtDesignConfig | null>(null);

  const undoableConfigChange = (newConfig: ArtDesignConfig) => {
    // 1. Immediately apply change for 60fps responsive UI
    onDesignConfigChange(newConfig);

    // 2. Capture clean snapshot of state before user started moving slider
    if (!pendingInitialSnapshotRef.current) {
      pendingInitialSnapshotRef.current = createSafeSnapshot(designConfigRef.current);
    }

    // 3. Debounce recording into undo stack so dragging sliders does not allocate gigabytes of memory
    if (undoDebounceTimerRef.current) {
      clearTimeout(undoDebounceTimerRef.current);
    }

    undoDebounceTimerRef.current = setTimeout(() => {
      try {
        if (pendingInitialSnapshotRef.current) {
          const snapshot = pendingInitialSnapshotRef.current;
          pendingInitialSnapshotRef.current = null;
          const nextStack = [...undoStackRef.current.slice(-29), snapshot];
          undoStackRef.current = nextStack;
          setUndoStack(nextStack);
          redoStackRef.current = [];
          setRedoStack([]);
        }
      } catch (e) {
        console.error("Error saving undo snapshot", e);
      }
    }, 350);
  };

  const handleUndo = () => {
    if (undoDebounceTimerRef.current) {
      clearTimeout(undoDebounceTimerRef.current);
      undoDebounceTimerRef.current = null;
    }
    pendingInitialSnapshotRef.current = null;

    if (undoStackRef.current.length === 0) {
      toast.info("Nothing to undo");
      return;
    }
    const prev = undoStackRef.current[undoStackRef.current.length - 1];
    const nextStack = undoStackRef.current.slice(0, -1);
    undoStackRef.current = nextStack;
    setUndoStack(nextStack);

    try {
      const currentClone = createSafeSnapshot(designConfigRef.current);
      const nextRedo = [...redoStackRef.current, currentClone];
      redoStackRef.current = nextRedo;
      setRedoStack(nextRedo);
    } catch (e) {
      console.error("Error recording redo snapshot", e);
    }

    onDesignConfigChange(prev);
    toast.success("Undo");
  };

  const handleRedo = () => {
    if (redoStackRef.current.length === 0) {
      toast.info("Nothing to redo");
      return;
    }
    const next = redoStackRef.current[redoStackRef.current.length - 1];
    const nextRedo = redoStackRef.current.slice(0, -1);
    redoStackRef.current = nextRedo;
    setRedoStack(nextRedo);

    try {
      const currentClone = createSafeSnapshot(designConfigRef.current);
      const nextStack = [...undoStackRef.current, currentClone];
      undoStackRef.current = nextStack;
      setUndoStack(nextStack);
    } catch (e) {
      console.error("Error recording redo snapshot", e);
    }

    onDesignConfigChange(next);
    toast.success("Redo");
  };
  // Keep refs up to date so keyboard handler always has fresh callbacks
  const handleUndoRef = useRef(handleUndo);
  const handleRedoRef = useRef(handleRedo);
  useEffect(() => { handleUndoRef.current = handleUndo; });
  useEffect(() => { handleRedoRef.current = handleRedo; });

  const [showGuidelines, setShowGuidelines] = useState<boolean>(true);
  const [activeTool, setActiveTool] = useState<CorelTool>('pick');
  const [cursorPos, setCursorPos] = useState<{ x: number; y: number } | null>(null);
  const [showShortcutsModal, setShowShortcutsModal] = useState<boolean>(false);
  const [textEditorModal, setTextEditorModal] = useState<{
    isOpen: boolean;
    targetLayer: 'name' | 'number';
    panelKey: 'front' | 'back' | 'collar' | 'sleeveLeft' | 'sleeveRight' | 'a4Print';
  }>({
    isOpen: false,
    targetLayer: 'name',
    panelKey: 'front'
  });
  const [rulersEnabled, setRulersEnabled] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('fivenest_pref_rulers');
      return saved !== null ? JSON.parse(saved) : true;
    } catch (e) {
      return true;
    }
  });
  const [rulerUnit, setRulerUnit] = useState<RulerUnit>(() => {
    try {
      const saved = localStorage.getItem('fivenest_pref_ruler_unit');
      if (saved && saved in RULER_UNITS) return saved as RulerUnit;
    } catch (e) {}
    return 'in';
  });

  // Default: Guidelines are LOCKED so users cannot accidentally displace them
  const [lockGuidelines, setLockGuidelines] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('fivenest_pref_lock_guidelines');
      return saved !== null ? JSON.parse(saved) : true;
    } catch (e) {
      return true;
    }
  });

  const handleToggleLockGuidelines = () => {
    setLockGuidelines(prev => {
      const next = !prev;
      localStorage.setItem('fivenest_pref_lock_guidelines', JSON.stringify(next));
      toast.success(next ? 'Guidelines Locked (Default)' : 'Guidelines Unlocked (Draggable)');
      return next;
    });
  };

  const panelOutlineConf = designConfig.panelOutline || { enabled: true, color: '#000000', widthPx: 2 };

  const updatePanelOutline = (fields: Partial<{ enabled: boolean; color: string; widthPx: number }>) => {
    const curr = designConfig.panelOutline || { enabled: true, color: '#000000', widthPx: 2 };
    onDesignConfigChange({
      ...designConfig,
      panelOutline: { ...curr, ...fields }
    });
    setPrefTrigger(prev => prev + 1);
  };

  const handleTogglePanelOutline = () => {
    const curr = designConfig.panelOutline || { enabled: true, color: '#000000', widthPx: 2 };
    const nextEnabled = !(curr.enabled ?? true);
    updatePanelOutline({ enabled: nextEnabled });
    toast.success(
      nextEnabled
        ? `Panel Outline ON (${curr.widthPx ?? 2}px ${curr.color || '#000000'})`
        : 'Panel Outline OFF'
    );
  };

  interface DraggingGuideState {
    type: 'vertical' | 'horizontal';
    isNew: boolean;
    originalIndex?: number;
    originalValue?: number;
    currentValInches: number;
    isDeleting: boolean;
    panelKey: 'front' | 'back' | 'sleeveLeft' | 'sleeveRight' | 'a4Print' | 'collar';
  }

  const [draggingGuide, setDraggingGuide] = useState<DraggingGuideState | null>(null);
  const draggingGuideRef = useRef<DraggingGuideState | null>(null);
  const [mouseClientPos, setMouseClientPos] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [canvasCursor, setCanvasCursor] = useState<string>('default');

  const handleSetRulerUnit = (unit: RulerUnit) => {
    setRulerUnit(unit);
    try {
      localStorage.setItem('fivenest_pref_ruler_unit', unit);
    } catch (e) {}
    toast.success(`Ruler Unit: ${RULER_UNITS[unit].label}`);
  };

  const cycleRulerUnit = () => {
    const units: RulerUnit[] = ['in', 'mm', 'cm', 'pt', 'ft'];
    const nextIdx = (units.indexOf(rulerUnit) + 1) % units.length;
    handleSetRulerUnit(units[nextIdx]);
  };
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>(() => {
    const isFromCorel = typeof window !== 'undefined' && (
      window.location.search.includes('corel_export') ||
      window.location.search.includes('source=corel')
    );
    return {
      zip: !isFromCorel,
      overlays: true,
      presets: true,
      trim: true,
      guidelines: true,
      fonts: true,
    };
  });

  const logoImagesRef = useRef<Record<string, HTMLImageElement>>({});

  const toggleCollapse = (key: string) => {
    setCollapsed(prev => ({ ...prev, [key]: !prev[key] }));
  };

  // Pre-load and cache all logos and background images for real-time canvas rendering
  useEffect(() => {
    const urls: string[] = [];

    // Collect all backgrounds and logos across all panels
    const panelKeys: ('front' | 'back' | 'collar' | 'sleeveLeft' | 'sleeveRight' | 'a4Print')[] = [
      'front', 'back', 'collar', 'sleeveLeft', 'sleeveRight', 'a4Print'
    ];

    panelKeys.forEach((key) => {
      const panel = designConfig[key];
      if (!panel) return;

      // Add backgrounds
      if (panel.backgroundType === 'upload') {
        let bgUrl = panel.uploadedFileUrl;
        if (key.startsWith('sleeve')) {
          bgUrl = previewSleeveType === 'full'
            ? (panel.uploadedFileFullUrl || panel.uploadedFileUrl)
            : (panel.uploadedFileHalfUrl || panel.uploadedFileUrl);
        }
        if (bgUrl) urls.push(bgUrl);
      }

      // Add logos
      if (panel.leftChestLogo?.enabled && panel.leftChestLogo.uploadedUrl) {
        urls.push(panel.leftChestLogo.uploadedUrl);
      }
      if (panel.rightChestLogo?.enabled && panel.rightChestLogo.uploadedUrl) {
        urls.push(panel.rightChestLogo.uploadedUrl);
      }
      if (panel.torsoLogo?.enabled && panel.torsoLogo.uploadedUrl) {
        urls.push(panel.torsoLogo.uploadedUrl);
      }
      if (panel.bottomLeftLogo?.enabled && panel.bottomLeftLogo.uploadedUrl) {
        urls.push(panel.bottomLeftLogo.uploadedUrl);
      }
    });

    // Load each unique URL
    const uniqueUrls = Array.from(new Set(urls));
    uniqueUrls.forEach((url) => {
      if (logoImagesRef.current[url]) return; // Already cached
      const img = new Image();
      if (url.startsWith('http://') || url.startsWith('https://')) {
        img.crossOrigin = 'anonymous';
      }
      img.onload = () => {
        logoImagesRef.current[url] = img;
        setPrefTrigger(prev => prev + 1); // Trigger canvas redrawing/re-composition
      };
      img.src = url;
    });
  }, [designConfig, previewSleeveType]);

  // Load presets from IndexedDB on mount, then sync with cloud
  useEffect(() => {
    let isMounted = true;
    const loadPresets = async () => {
      try {
        // 1. Instant load from local IndexedDB
        const local = await getLocalPresets(currentUser?.email);
        if (isMounted && local.length > 0) {
          setCustomPresets(local);
        }

        // 2. Cloud sync if user is logged in
        if (currentUser?.email || currentUser?.id) {
          const cloud = await fetchCloudPresets(currentUser.email, currentUser.id);
          if (isMounted && cloud && cloud.length > 0) {
            const map = new Map<string, DesignPresetItem>();
            local.forEach(p => map.set(p.name, p));
            cloud.forEach(p => map.set(p.name, p));
            const merged = Array.from(map.values());
            setCustomPresets(merged);
          }
        }
      } catch (err) {
        console.warn('Preset sync error:', err);
      }
    };

    loadPresets();
    return () => { isMounted = false; };
  }, [currentUser?.email, currentUser?.id]);

  const handleSavePreset = async () => {
    const name = newPresetName.trim();
    if (!name) {
      toast.error("Please enter a preset name.");
      return;
    }

    setIsSavingPreset(true);
    try {
      const now = new Date();
      const expiresAt = new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000).toISOString();
      const clonedConfig: ArtDesignConfig = JSON.parse(JSON.stringify(designConfig));
      const newPreset: DesignPresetItem = {
        id: `preset_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
        name,
        category: 'custom',
        description: `Active for 3 days`,
        config: clonedConfig,
        createdAt: now.toISOString(),
        expiresAt,
        updatedAt: now.toISOString()
      };

      // Filter out duplicate names and expired presets
      const validExisting = customPresets.filter(p => p.name !== name && isPresetValid(p));
      let replacedOldest = false;
      let updated: DesignPresetItem[];

      // Enforce max 3 cloud presets: auto-replace oldest if at limit
      if (validExisting.length >= MAX_CLOUD_PRESETS) {
        replacedOldest = true;
        updated = [...validExisting.slice(-(MAX_CLOUD_PRESETS - 1)), newPreset];
      } else {
        updated = [...validExisting, newPreset];
      }

      setCustomPresets(updated);

      // Save to IndexedDB (unlimited quota, handles all high-res textures)
      await savePresetToIndexedDB(newPreset);

      // Save to Cloud (Supabase & MongoDB)
      if (currentUser?.email || currentUser?.id) {
        savePresetsToCloud(updated, currentUser.email, currentUser.id).catch(() => {});
      }

      setNewPresetName("");
      const successMsg = replacedOldest 
        ? `Saved "${name}"! (Replaced oldest preset to stay within max 3 cloud limit)`
        : `Saved "${name}" to cloud! (Active for 3 days)`;
      setPresetStatus(successMsg);
      toast.success(successMsg);
      setTimeout(() => setPresetStatus(null), 5000);
    } catch (err: any) {
      console.error("Save preset error:", err);
      toast.error("Failed to save preset: " + (err.message || "Storage error"));
    } finally {
      setIsSavingPreset(false);
    }
  };

  const handleLoadPreset = (preset: DesignPresetItem) => {
    try {
      const clonedConfig: ArtDesignConfig = JSON.parse(JSON.stringify(preset.config));

      // FACTORY FONT VARIATION PRESETS: Preserve existing background artwork, uploads, colors, collars & trims completely!
      if (preset.isFontVariationOnly || preset.category === 'factory') {
        const mergedConfig: ArtDesignConfig = {
          ...designConfig,
          front: {
            ...designConfig.front,
            nameConfig: clonedConfig.front?.nameConfig ? { ...designConfig.front.nameConfig, ...clonedConfig.front.nameConfig } : designConfig.front.nameConfig,
            numberConfig: clonedConfig.front?.numberConfig ? { ...designConfig.front.numberConfig, ...clonedConfig.front.numberConfig } : designConfig.front.numberConfig,
          },
          back: {
            ...designConfig.back,
            nameConfig: clonedConfig.back?.nameConfig ? { ...designConfig.back.nameConfig, ...clonedConfig.back.nameConfig } : designConfig.back.nameConfig,
            numberConfig: clonedConfig.back?.numberConfig ? { ...designConfig.back.numberConfig, ...clonedConfig.back.numberConfig } : designConfig.back.numberConfig,
          },
          sleeveLeft: {
            ...designConfig.sleeveLeft,
            nameConfig: clonedConfig.sleeveLeft?.nameConfig ? { ...designConfig.sleeveLeft.nameConfig, ...clonedConfig.sleeveLeft.nameConfig } : designConfig.sleeveLeft.nameConfig,
            numberConfig: clonedConfig.sleeveLeft?.numberConfig ? { ...designConfig.sleeveLeft.numberConfig, ...clonedConfig.sleeveLeft.numberConfig } : designConfig.sleeveLeft.numberConfig,
          },
          sleeveRight: {
            ...designConfig.sleeveRight,
            nameConfig: clonedConfig.sleeveRight?.nameConfig ? { ...designConfig.sleeveRight.nameConfig, ...clonedConfig.sleeveRight.nameConfig } : designConfig.sleeveRight.nameConfig,
            numberConfig: clonedConfig.sleeveRight?.numberConfig ? { ...designConfig.sleeveRight.numberConfig, ...clonedConfig.sleeveRight.numberConfig } : designConfig.sleeveRight.numberConfig,
          },
          a4Print: {
            ...designConfig.a4Print,
            nameConfig: clonedConfig.a4Print?.nameConfig ? { ...designConfig.a4Print.nameConfig, ...clonedConfig.a4Print.nameConfig } : designConfig.a4Print.nameConfig,
            numberConfig: clonedConfig.a4Print?.numberConfig ? { ...designConfig.a4Print.numberConfig, ...clonedConfig.a4Print.numberConfig } : designConfig.a4Print.numberConfig,
          }
        };

        const fontFamilies: string[] = [
          clonedConfig.back?.nameConfig?.fontFamily,
          clonedConfig.back?.numberConfig?.fontFamily
        ].filter(Boolean) as string[];

        if (typeof document !== 'undefined' && document.fonts) {
          fontFamilies.forEach(ff => {
            document.fonts.load(`bold 32px "${ff}"`).then(() => {
              setPrefTrigger(prev => prev + 1);
            }).catch(() => {});
            document.fonts.load(`32px "${ff}"`).then(() => {
              setPrefTrigger(prev => prev + 1);
            }).catch(() => {});
            if (ff.toLowerCase().includes('barcelona')) {
              document.fonts.load(`bold 32px "Barcelona_2013_HD"`).catch(() => {});
              document.fonts.load(`bold 32px "barcelona_2013_by_hd"`).catch(() => {});
              document.fonts.load(`bold 32px "Barcelona 2013 HD"`).catch(() => {});
              document.fonts.load(`32px "Barcelona_2013_HD"`).catch(() => {});
            }
          });
        }

        onDesignConfigChange(mergedConfig);
        setPrefTrigger(prev => prev + 1);
        toast.success(`Applied "${preset.name}" font styling.`);
        return;
      }

      // Pre-cache all image URLs in the loaded preset so canvas immediately paints
      const urls: string[] = [];
      const panelKeys: (keyof ArtDesignConfig)[] = ['front', 'back', 'sleeveLeft', 'sleeveRight', 'a4Print', 'collar'];
      panelKeys.forEach(k => {
        const p: any = clonedConfig[k];
        if (!p) return;
        if (p.uploadedFileUrl) urls.push(p.uploadedFileUrl);
        if (p.uploadedFileHalfUrl) urls.push(p.uploadedFileHalfUrl);
        if (p.uploadedFileFullUrl) urls.push(p.uploadedFileFullUrl);
        if (p.leftChestLogo?.uploadedUrl) urls.push(p.leftChestLogo.uploadedUrl);
        if (p.rightChestLogo?.uploadedUrl) urls.push(p.rightChestLogo.uploadedUrl);
        if (p.torsoLogo?.uploadedUrl) urls.push(p.torsoLogo.uploadedUrl);
        if (p.bottomLeftLogo?.uploadedUrl) urls.push(p.bottomLeftLogo.uploadedUrl);
      });

      urls.forEach(url => {
        if (!logoImagesRef.current[url]) {
          const img = new Image();
          if (url.startsWith('http://') || url.startsWith('https://')) {
            img.crossOrigin = 'anonymous';
          }
          img.onload = () => {
            logoImagesRef.current[url] = img;
            setPrefTrigger(prev => prev + 1);
          };
          img.src = url;
        }
      });

      // Ensure any fonts configured in the preset are loaded into document.fonts
      const fontFamilies: string[] = [];
      panelKeys.forEach(k => {
        const p: any = clonedConfig[k];
        if (!p) return;
        if (p.nameConfig?.fontFamily) fontFamilies.push(p.nameConfig.fontFamily);
        if (p.numberConfig?.fontFamily) fontFamilies.push(p.numberConfig.fontFamily);
        if (p.sizeTagConfig?.fontFamily) fontFamilies.push(p.sizeTagConfig.fontFamily);
      });
      if (typeof document !== 'undefined' && document.fonts) {
        fontFamilies.forEach(ff => {
          document.fonts.load(`bold 32px "${ff}"`).then(() => {
            setPrefTrigger(prev => prev + 1);
          }).catch(() => {});
        });
      }

      onDesignConfigChange(clonedConfig);
      setPrefTrigger(prev => prev + 1);
      toast.success(`Loaded "${preset.name}" preset.`);
    } catch (err: any) {
      console.error("Load preset error:", err);
      toast.error("Could not load preset: " + err.message);
    }
  };

  const handleDeletePreset = async (preset: DesignPresetItem) => {
    if (!confirm(`Delete preset "${preset.name}"?`)) return;
    try {
      const updated = customPresets.filter(p => p.id !== preset.id && p.name !== preset.name);
      setCustomPresets(updated);
      await deletePresetFromIndexedDB(preset.id || preset.name);
      if (currentUser?.email || currentUser?.id) {
        savePresetsToCloud(updated, currentUser.email, currentUser.id).catch(() => {});
      }
      toast.info(`Deleted preset "${preset.name}".`);
    } catch (err: any) {
      console.error("Delete preset error:", err);
    }
  };

  const handleExportJSON = () => {
    if (customPresets.length === 0) {
      toast.error("No custom presets to export.");
      return;
    }
    downloadPresetsFile(customPresets, `fivenest-presets-${currentUser?.email?.split('@')[0] || 'custom'}.json`);
    toast.success("Downloaded presets JSON file.");
  };

  const handleImportJSON = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (ev) => {
      const text = ev.target?.result as string;
      const parsed = parsePresetsJSON(text);
      if (parsed && parsed.length > 0) {
        const merged = [...customPresets];
        for (const item of parsed) {
          if (!merged.some(m => m.name === item.name)) {
            merged.push(item);
            await savePresetToIndexedDB(item);
          }
        }
        setCustomPresets(merged);
        if (currentUser?.email || currentUser?.id) {
          savePresetsToCloud(merged, currentUser.email, currentUser.id).catch(() => {});
        }
        toast.success(`Imported ${parsed.length} presets successfully!`);
      } else {
        toast.error("Invalid preset JSON format.");
      }
    };
    reader.readAsText(file);
    if (e.target) e.target.value = '';
  };

  // Sync preference updates
  useEffect(() => {
    const handlePrefChanged = () => {
      setPrefTrigger(prev => prev + 1);
    };
    window.addEventListener('storage-preference-changed', handlePrefChanged);
    return () => window.removeEventListener('storage-preference-changed', handlePrefChanged);
  }, []);

  // Load custom fonts on mount
  useEffect(() => {
    const savedFonts = localStorage.getItem('teedex_custom_fonts');
    if (savedFonts) {
      try {
        const parsed = JSON.parse(savedFonts) as {name: string, url: string}[];
        setCustomFonts(parsed);
        parsed.forEach(async (font) => {
          try {
            let alreadyLoaded = false;
            document.fonts.forEach(f => {
              if (f.family === font.name) alreadyLoaded = true;
            });
            if (!alreadyLoaded) {
              try {
                const fontFace = new FontFace(font.name, `url(${font.url})`);
                const loaded = await fontFace.load();
                document.fonts.add(loaded);
              } catch (loadErr) {
                // If legacy saved data URL has corrupted post table, auto-repair and load
                try {
                  const rawBuffer = dataUrlToArrayBuffer(font.url);
                  await loadFontBinaryIntoBrowser(font.name, rawBuffer);
                } catch (repairErr) {
                  console.warn("Could not repair stored font:", font.name, repairErr);
                }
              }
            }
          } catch (e) {
            console.error("Error loading custom font from storage", e);
          }
        });
      } catch (e) {
        console.error("Failed to parse saved fonts", e);
      }
    }
  }, []);
  
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const frontCanvasRef = useRef<HTMLCanvasElement>(null);
  const backCanvasRef = useRef<HTMLCanvasElement>(null);
  const leftSleeveCanvasRef = useRef<HTMLCanvasElement>(null);
  const rightSleeveCanvasRef = useRef<HTMLCanvasElement>(null);
  const collarCanvasRef = useRef<HTMLCanvasElement>(null);
  const a4CanvasRef = useRef<HTMLCanvasElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const zipInputRef = useRef<HTMLInputElement>(null);
  const scrollWrapperRef = useRef<HTMLDivElement>(null);
  const textureCache = useRef<Map<string, HTMLImageElement>>(new Map());
  const textBoundingBoxesRef = useRef<{
    [key: string]: { x: number; y: number; w: number; h: number };
  }>({});
  const isDraggingTextRef = useRef<boolean>(false);
  const textDragOffsetYRef = useRef<number>(0); // grab offset in canvas-pixels so text doesn't jump
  const textDragOffsetXRef = useRef<number>(0); // horizontal grab offset for front panel 2D drag
  const dragStartMousePosRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const dragStartTextPosRef = useRef<{ x: number; y: number }>({ x: 50, y: 50 });
  const hasMovedTextRef = useRef<boolean>(false);
  const dragStartConfigRef = useRef<ArtDesignConfig | null>(null); // snapshot config at drag start for clean undo
  const isDraggingBgRef = useRef<boolean>(false);
  const dragStartBgPosRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const hasMovedBgRef = useRef<boolean>(false);
  const touchStartRef = useRef<{
    x: number;
    y: number;
    scrollLeft: number;
    scrollTop: number;
    distance: number;
    zoom: number;
  } | null>(null);
  const panStartRef = useRef<{
    startX: number;
    startY: number;
    initialPanX: number;
    initialPanY: number;
  } | null>(null);

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 1) {
      const touch = e.touches[0];
      setIsPanning(true);
      panStartRef.current = {
        startX: touch.clientX,
        startY: touch.clientY,
        initialPanX: panOffset.x,
        initialPanY: panOffset.y
      };
      touchStartRef.current = null;
    } else if (e.touches.length === 2) {
      setIsPanning(false);
      panStartRef.current = null;
      const t1 = e.touches[0];
      const t2 = e.touches[1];
      const distance = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
      const wrapper = scrollWrapperRef.current;
      const rect = wrapper ? wrapper.getBoundingClientRect() : { left: 0, top: 0 };
      const centerX = (t1.clientX + t2.clientX) / 2 - rect.left;
      const centerY = (t1.clientY + t2.clientY) / 2 - rect.top;
      touchStartRef.current = {
        x: centerX,
        y: centerY,
        scrollLeft: 0,
        scrollTop: 0,
        distance,
        zoom: zoom
      };
    }
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 1 && panStartRef.current) {
      if (e.cancelable) e.preventDefault();
      const touch = e.touches[0];
      const deltaX = touch.clientX - panStartRef.current.startX;
      const deltaY = touch.clientY - panStartRef.current.startY;
      setPanOffset({
        x: panStartRef.current.initialPanX + deltaX,
        y: panStartRef.current.initialPanY + deltaY
      });
    } else if (e.touches.length === 2 && touchStartRef.current && touchStartRef.current.distance > 0) {
      if (e.cancelable) e.preventDefault();
      const t1 = e.touches[0];
      const t2 = e.touches[1];
      const currentDistance = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
      const ratio = currentDistance / touchStartRef.current.distance;
      // Clamped: Max zoom out is 50% (0.50), Zoom In up to 400% (4.0)
      const newZoom = Math.min(4.0, Math.max(0.50, Math.round(touchStartRef.current.zoom * ratio * 100) / 100));
      if (newZoom !== zoom) {
        const wrapper = scrollWrapperRef.current;
        const rect = wrapper ? wrapper.getBoundingClientRect() : { width: window.innerWidth, height: window.innerHeight };
        const centerX = rect.width / 2;
        const centerY = rect.height / 2;
        const worldX = (centerX - panOffset.x) / zoom;
        const worldY = (centerY - panOffset.y) / zoom;
        const newPanX = Math.round(centerX - worldX * newZoom);
        const newPanY = Math.round(centerY - worldY * newZoom);
        setZoom(newZoom);
        setPanOffset({ x: newPanX, y: newPanY });
      }
    }
  };

  const handleTouchEnd = () => {
    panStartRef.current = null;
    touchStartRef.current = null;
    setIsPanning(false);
  };

  const handleZoomChange = (newZoom: number) => {
    const wrapper = scrollWrapperRef.current;
    // Clamped: Max zoom out is 50% (0.50), Zoom In up to 400% (4.0)
    const clampedZoom = Math.min(4.0, Math.max(0.50, Math.round(newZoom * 100) / 100));
    if (clampedZoom === zoom) return;

    if (!wrapper) {
      setZoom(clampedZoom);
      return;
    }
    const rect = wrapper.getBoundingClientRect();
    // ALWAYS ZOOM FROM THE EXACT CENTER OF THE VIEWPORT
    const centerX = rect.width / 2;
    const centerY = rect.height / 2;

    const worldX = (centerX - panOffset.x) / zoom;
    const worldY = (centerY - panOffset.y) / zoom;

    const newPanX = Math.round(centerX - worldX * clampedZoom);
    const newPanY = Math.round(centerY - worldY * clampedZoom);

    setZoom(clampedZoom);
    setPanOffset({ x: newPanX, y: newPanY });
  };

  const handleFitToScreen = () => {
    const wrapper = scrollWrapperRef.current;
    if (!wrapper) {
      setZoom(1);
      setPanOffset({ x: 0, y: 0 });
      return;
    }
    const containerW = wrapper.clientWidth;
    const containerH = wrapper.clientHeight;
    if (containerW <= 0 || containerH <= 0) return;

    const currentRulerOffset = rulersEnabled ? Math.round(0.55 * scale) : 0;
    
    let contentW = 0;
    let contentH = 0;

    if (activeTab === 'dual') {
      const leftW = sleeveSpreadWidth + currentRulerOffset;
      const frontW = width + currentRulerOffset;
      const backW = width + currentRulerOffset;
      const rightW = sleeveSpreadWidth + currentRulerOffset;
      const gap = 24;
      contentW = leftW + frontW + backW + rightW + (gap * 3) + 24;
      const collarH = collarSpreadHeight + currentRulerOffset + 24;
      contentH = Math.max(height + currentRulerOffset, sleeveSpreadHeight + currentRulerOffset) + collarH + 40;
    } else {
      contentW = width + currentRulerOffset + 24;
      contentH = height + currentRulerOffset + 40;
    }

    const padX = 40;
    const padY = 40;
    const availW = Math.max(100, containerW - padX);
    const availH = Math.max(100, containerH - padY);

    const fitRatio = Math.min(availW / contentW, availH / contentH);
    const optimalZoom = Math.min(2.0, Math.max(0.50, parseFloat(fitRatio.toFixed(2))));

    const newPanX = Math.round((containerW - contentW * optimalZoom) / 2);
    const newPanY = Math.round((containerH - contentH * optimalZoom) / 2);

    setZoom(optimalZoom);
    setPanOffset({ x: newPanX, y: newPanY });
  };

  // Global window listeners for pan dragging and guideline dragging
  useEffect(() => {
    const handleWindowMouseMove = (e: MouseEvent) => {
      if (panStartRef.current) {
        const deltaX = e.clientX - panStartRef.current.startX;
        const deltaY = e.clientY - panStartRef.current.startY;
        setPanOffset({
          x: panStartRef.current.initialPanX + deltaX,
          y: panStartRef.current.initialPanY + deltaY
        });
      }
      if (draggingGuideRef.current) {
        setMouseClientPos({ x: e.clientX, y: e.clientY });
      }
    };

    const handleWindowMouseUp = () => {
      if (panStartRef.current) {
        panStartRef.current = null;
        setIsPanning(false);
      }
      if (draggingGuideRef.current) {
        handleCanvasMouseUp();
      }
    };

    const handleWindowBlur = () => {
      setSpaceKeyPressed(false);
      setAltKeyPressed(false);
      setIsPanning(false);
      panStartRef.current = null;
    };

    window.addEventListener('mousemove', handleWindowMouseMove);
    window.addEventListener('mouseup', handleWindowMouseUp);
    window.addEventListener('blur', handleWindowBlur);
    return () => {
      window.removeEventListener('mousemove', handleWindowMouseMove);
      window.removeEventListener('mouseup', handleWindowMouseUp);
      window.removeEventListener('blur', handleWindowBlur);
    };
  }, []);

  // Auto-fit panels to screen on first mount
  useEffect(() => {
    const timer = setTimeout(() => handleFitToScreen(), 350);
    return () => clearTimeout(timer);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab]);

  // Physical dimensions based on active tab and metadata
  let physicalHeight = 30;
  let physicalWidth = 22;

  if (activeTab === 'sleeveLeft' || activeTab === 'sleeveRight') {
    physicalHeight = previewSleeveType === 'full' ? 25 : 11;
    physicalWidth = 19;
  } else if (activeTab === 'a4Print') {
    physicalHeight = 11;
    physicalWidth = 10;
  } else if (activeTab === 'collar') {
    physicalHeight = 4.5;
    physicalWidth = 18;
  }

  // Display canvas pixel dimensions dynamically based on physical aspect ratio (rounded to even integers)
  const maxW = 480;
  const maxH = 530;
  const physicalAspect = physicalWidth / physicalHeight;
  const maxAspect = maxW / maxH;

  let width = 380;
  let height = 530;

  if (physicalAspect > maxAspect) {
    // Width limited
    width = maxW; // 480 is even
    height = Math.round((width / physicalAspect) / 2) * 2;
  } else {
    // Height limited
    height = maxH; // 530 is even
    width = Math.round((height * physicalAspect) / 2) * 2;
  }

  const scale = width / physicalWidth;

  // Sleeve dimensions for full 4-panel spread (Top-Aligned, Half 11" / Full 25")
  const sleeveSpreadPhysicalH = previewSleeveType === 'full' ? 25 : 11;
  const sleeveSpreadPhysicalW = 19;
  const sleeveSpreadWidth = Math.round(sleeveSpreadPhysicalW * scale);
  const sleeveSpreadHeight = Math.round(sleeveSpreadPhysicalH * scale);

  // Collar dimensions for spread layout (18" x 4.5" - slightly smaller & proportional to jersey panels)
  const collarSpreadPhysicalW = 18;
  const collarSpreadPhysicalH = 4.5;
  const collarSpreadWidth = Math.round(collarSpreadPhysicalW * scale);
  const collarSpreadHeight = Math.round(collarSpreadPhysicalH * scale);

  // A4 Size Back Print dimensions for spread layout (10" x 11")
  const a4SpreadPhysicalW = 10;
  const a4SpreadPhysicalH = 11;
  const a4SpreadWidth = Math.round(a4SpreadPhysicalW * scale);
  const a4SpreadHeight = Math.round(a4SpreadPhysicalH * scale);

  const activePanel = activeTab === 'threeD'
    ? designConfig.front
    : activeTab === 'dual'
      ? ((dualActivePanel === 'collar' ? (designConfig.collar || defaultDesignConfig.collar!) : designConfig[dualActivePanel]) as PanelConfig)
      : ((activeTab === 'collar' ? (designConfig.collar || defaultDesignConfig.collar!) : designConfig[activeTab]) as PanelConfig);

  // Helper to trigger parent update
  const updateActivePanel = (updatedFields: Partial<PanelConfig | CollarConfig>) => {
    const targetTab = activeTab === 'threeD' ? 'front' : activeTab === 'dual' ? dualActivePanel : activeTab;
    const currentTargetPanel = targetTab === 'collar' 
      ? (designConfig.collar || defaultDesignConfig.collar!) 
      : designConfig[targetTab as keyof ArtDesignConfig];
    const updated = {
      ...designConfig,
      [targetTab]: {
        ...currentTargetPanel,
        ...updatedFields
      }
    };
    if (targetTab === 'collar' && 'uploadedFileUrl' in updatedFields && !updatedFields.uploadedFileUrl) {
      if (updated.trim?.collar) {
        updated.trim = {
          ...updated.trim,
          collar: {
            ...updated.trim.collar,
            uploadedUrl: null
          }
        };
      }
    }
    undoableConfigChange(updated as ArtDesignConfig);
  };

  // ToolBox Foreground (Fill) & Stroke Handlers (Illustrator standard)
  const handleToolboxUpdateFillColor = (color: string) => {
    const targetLayer: 'name' | 'number' = activeTextLayer || (activePanel.nameConfig?.enabled ? 'name' : activePanel.numberConfig?.enabled ? 'number' : activePanel.nameConfig ? 'name' : 'number');
    if (targetLayer === 'number' && activePanel.numberConfig) {
      updateActivePanel({
        numberConfig: {
          ...activePanel.numberConfig,
          color,
          fillType: 'solid'
        }
      });
    } else if (activePanel.nameConfig) {
      updateActivePanel({
        nameConfig: {
          ...activePanel.nameConfig,
          color,
          fillType: 'solid'
        }
      });
    }
  };

  const handleToolboxUpdateStrokeColor = (strokeColor: string) => {
    const targetLayer: 'name' | 'number' = activeTextLayer || (activePanel.nameConfig?.enabled ? 'name' : activePanel.numberConfig?.enabled ? 'number' : activePanel.nameConfig ? 'name' : 'number');
    if (targetLayer === 'number' && activePanel.numberConfig) {
      updateActivePanel({
        numberConfig: {
          ...activePanel.numberConfig,
          strokeColor,
          strokeType: 'solid'
        }
      });
    } else if (activePanel.nameConfig) {
      updateActivePanel({
        nameConfig: {
          ...activePanel.nameConfig,
          strokeColor,
          strokeType: 'solid'
        }
      });
    }
  };

  const handleToolboxSwapFillStroke = () => {
    const targetLayer: 'name' | 'number' = activeTextLayer || (activePanel.nameConfig?.enabled ? 'name' : activePanel.numberConfig?.enabled ? 'number' : activePanel.nameConfig ? 'name' : 'number');
    if (targetLayer === 'number' && activePanel.numberConfig) {
      const oldFill = activePanel.numberConfig.color || '#000000';
      const oldStroke = activePanel.numberConfig.strokeColor || '#ffffff';
      updateActivePanel({
        numberConfig: {
          ...activePanel.numberConfig,
          color: oldStroke,
          strokeColor: oldFill
        }
      });
      toast.success('Swapped Number Fill & Stroke (Shift+X)');
    } else if (activePanel.nameConfig) {
      const oldFill = activePanel.nameConfig.color || '#000000';
      const oldStroke = activePanel.nameConfig.strokeColor || '#ffffff';
      updateActivePanel({
        nameConfig: {
          ...activePanel.nameConfig,
          color: oldStroke,
          strokeColor: oldFill
        }
      });
      toast.success('Swapped Name Fill & Stroke (Shift+X)');
    }
  };

  const handleToolboxDefaultFillStroke = () => {
    const targetLayer: 'name' | 'number' = activeTextLayer || (activePanel.nameConfig?.enabled ? 'name' : activePanel.numberConfig?.enabled ? 'number' : activePanel.nameConfig ? 'name' : 'number');
    if (targetLayer === 'number' && activePanel.numberConfig) {
      updateActivePanel({
        numberConfig: {
          ...activePanel.numberConfig,
          color: '#000000',
          fillType: 'solid',
          strokeColor: '#ffffff',
          strokeType: 'solid'
        }
      });
      toast.success('Reset Number to Default Colors (Black & White)');
    } else if (activePanel.nameConfig) {
      updateActivePanel({
        nameConfig: {
          ...activePanel.nameConfig,
          color: '#000000',
          fillType: 'solid',
          strokeColor: '#ffffff',
          strokeType: 'solid'
        }
      });
      toast.success('Reset Name to Default Colors (Black & White)');
    }
  };

  const handleSwapFillStrokeRef = useRef(handleToolboxSwapFillStroke);
  const handleDefaultFillStrokeRef = useRef(handleToolboxDefaultFillStroke);
  useEffect(() => { handleSwapFillStrokeRef.current = handleToolboxSwapFillStroke; });
  useEffect(() => { handleDefaultFillStrokeRef.current = handleToolboxDefaultFillStroke; });

  const updateTrimConfig = (partKey: 'collar' | 'placket' | 'sleeveStripe', updatedFields: Partial<TrimPartConfig>) => {
    const currentTrim = designConfig.trim || {
      collar: { color: designConfig.front.generatedColor1, uploadedUrl: null },
      placket: { color: designConfig.front.generatedColor1, uploadedUrl: null },
      sleeveStripe: { enabled: false, color: designConfig.front.generatedColor1, uploadedUrl: null, height: 2.0, fillType: 'solid' }
    };
    const updated = {
      ...designConfig,
      trim: {
        ...currentTrim,
        [partKey]: {
          ...currentTrim[partKey],
          ...updatedFields
        }
      }
    };
    onDesignConfigChange(updated);
  };

  const updateButtonColor = (color: string) => {
    const currentTrim = designConfig.trim || {
      collar: { color: designConfig.front.generatedColor1, uploadedUrl: null },
      placket: { color: designConfig.front.generatedColor1, uploadedUrl: null },
      sleeveStripe: { enabled: false, color: designConfig.front.generatedColor1, uploadedUrl: null, height: 2.0, fillType: 'solid' },
      buttonColor: '#ffffff'
    };
    const updated = {
      ...designConfig,
      trim: {
        ...currentTrim,
        buttonColor: color
      }
    };
    onDesignConfigChange(updated);
  };

  const handleTrimFileUpload = (partKey: 'collar' | 'placket' | 'sleeveStripe', e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onload = (event) => {
        const url = event.target?.result as string;
        if (!url) return;

        const img = new Image();
        img.src = url;
        logoImagesRef.current[url] = img;

        if (partKey === 'collar') {
          const edgeColor = sampleImageEdgeColor(img);
          const currentCollar = designConfig.collar || defaultDesignConfig.collar!;
          const currentTrim = designConfig.trim || {
            collar: { color: designConfig.front.generatedColor1, uploadedUrl: null },
            placket: { color: designConfig.front.generatedColor1, uploadedUrl: null },
            sleeveStripe: { enabled: false, color: designConfig.front.generatedColor1, uploadedUrl: null, height: 2.0, fillType: 'solid' },
            buttonColor: '#ffffff'
          };
          const updated = {
            ...designConfig,
            collar: {
              ...currentCollar,
              backgroundType: 'upload' as const,
              uploadedFileUrl: url,
              generatedStyle: 'solid',
              generatedColor1: edgeColor || currentCollar.generatedColor1
            },
            trim: {
              ...currentTrim,
              collar: {
                ...currentTrim.collar,
                uploadedUrl: url,
                color: edgeColor || currentTrim.collar?.color || designConfig.front.generatedColor1
              }
            }
          };
          onDesignConfigChange(updated);
          setPrefTrigger(prev => prev + 1);

          img.onload = () => {
            const sampled = sampleImageEdgeColor(img);
            if (sampled && sampled !== edgeColor) {
              const refreshed = {
                ...updated,
                collar: { ...updated.collar, generatedColor1: sampled },
                trim: { ...updated.trim, collar: { ...updated.trim.collar, color: sampled } }
              };
              onDesignConfigChange(refreshed);
              setPrefTrigger(prev => prev + 1);
            }
          };
        } else {
          updateTrimConfig(partKey, { uploadedUrl: url });
        }
      };
      reader.readAsDataURL(file);
    }
    e.target.value = '';
  };

  const isLightColor = (colorStr: string): boolean => {
    if (!colorStr) return false;
    if (colorStr.startsWith('#')) {
      const hex = colorStr.replace('#', '');
      const r = parseInt(hex.substring(0, 2), 16) || 0;
      const g = parseInt(hex.substring(2, 4), 16) || 0;
      const b = parseInt(hex.substring(4, 6), 16) || 0;
      return (r * 0.299 + g * 0.587 + b * 0.114) > 160;
    }
    return false;
  };

  const handleAutoAnalyzeColors = () => {
    if (!threeDRef.current) return;
    const analysis = threeDRef.current.analyzeColors();
    if (analysis) {
      setExtractedPalette(analysis.palette || []);
      const newCollarColor = analysis.neck || analysis.dominant;
      const newAccentColor = analysis.accent || analysis.dominant;

      const currentTrim = designConfig.trim || {
        collar: { color: designConfig.front.generatedColor1, uploadedUrl: null },
        placket: { color: designConfig.front.generatedColor1, uploadedUrl: null },
        sleeveStripe: { enabled: false, color: designConfig.front.generatedColor1, uploadedUrl: null, height: 2.0, fillType: 'solid' }
      };

      const updated = {
        ...designConfig,
        trim: {
          ...currentTrim,
          collar: {
            ...currentTrim.collar,
            color: newCollarColor
          },
          placket: {
            ...currentTrim.placket,
            color: newCollarColor
          },
          sleeveStripe: {
            ...currentTrim.sleeveStripe,
            color: newAccentColor
          }
        }
      };
      undoableConfigChange(updated as ArtDesignConfig);
      toast.success('Artwork analyzed! Collar and trim colors updated automatically.');
    }
  };

  const handleApplyPaletteColorToCollar = (color: string) => {
    updateTrimConfig('collar', { color });
    toast.success(`Applied ${color} to collar`);
  };

  const handleCustomBgUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onload = (event) => {
        const url = event.target?.result as string;
        setThreeDBgImageUrl(url);
        toast.success('Custom 3D background loaded');
      };
      reader.readAsDataURL(file);
    }
  };

  const handleDownload4AnglesZip = async () => {
    if (!threeDRef.current) return;
    setIsExportingMockup(true);
    setExportMockupStatus('Capturing 4 dimension views...');

    try {
      const views = await threeDRef.current.captureAll4Views((step, total) => {
        setExportMockupStatus(`Capturing angle ${step} of ${total}...`);
      });

      setExportMockupStatus('Packaging JPG files into ZIP...');
      const JSZip = (await import('jszip')).default;
      const zip = new JSZip();
      const orderPrefix = metadata?.orderNumber ? `${metadata.orderNumber}_` : '';

      const angles = [
        { name: `${orderPrefix}Mockup_01_Front.jpg`, dataUrl: views.front },
        { name: `${orderPrefix}Mockup_02_Back.jpg`, dataUrl: views.back },
        { name: `${orderPrefix}Mockup_03_Left_34.jpg`, dataUrl: views.left },
        { name: `${orderPrefix}Mockup_04_Right_34.jpg`, dataUrl: views.right },
      ];

      for (const angle of angles) {
        const base64Data = angle.dataUrl.split(',')[1];
        zip.file(angle.name, base64Data, { base64: true });
      }

      const zipBlob = await zip.generateAsync({ type: 'blob' });
      const url = URL.createObjectURL(zipBlob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${orderPrefix}3D_Mockup_4_Angles.zip`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);

      toast.success('4-Dimension Mockups ZIP downloaded!');
      setExportMockupStatus('ZIP Downloaded successfully!');
      setTimeout(() => {
        setIsExportingMockup(false);
        setExportMockupStatus('');
      }, 2000);
    } catch (err) {
      console.error('Failed to export 4 angles zip:', err);
      toast.error('Failed to export 3D mockups.');
      setIsExportingMockup(false);
      setExportMockupStatus('');
    }
  };

  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onload = (event) => {
        const url = event.target?.result as string;
        setPresentationBrandLogo(url);
        localStorage.setItem('fivenest_presentation_brand_logo', url);
        toast.success('Brand logo added to presentation board!');
      };
      reader.readAsDataURL(file);
    }
  };

  const handleRemoveLogo = () => {
    setPresentationBrandLogo(null);
    localStorage.removeItem('fivenest_presentation_brand_logo');
    if (logoUploadInputRef.current) {
      logoUploadInputRef.current.value = '';
    }
    toast.success('Brand logo removed');
  };

  const handleUpdateBrandName = (name: string) => {
    setPresentationBrandName(name);
    localStorage.setItem('fivenest_presentation_brand_name', name);
  };

  const handleDownloadPresentationBoard = async () => {
    if (!threeDRef.current) return;
    setIsExportingMockup(true);
    setExportMockupStatus('Capturing 4 camera angles...');

    try {
      const views = await threeDRef.current.captureAll4Views((step, total) => {
        setExportMockupStatus(`Rendering angle ${step} of ${total}...`);
      });

      setExportMockupStatus(
        presentationFormat === 'mobile'
          ? 'Composing Mobile/WhatsApp (1080×1920)...'
          : 'Composing Desktop Presentation Board (2400×1600)...'
      );

      const presentationJpg = await generatePresentationBoard(views, {
        orderNumber: metadata?.orderNumber || 'CUSTOM-ORDER',
        designName: 'Sublimation Polo Jersey',
        bgColor: threeDBgColor,
        sleeveType: previewSleeveType,
        brandName: presentationBrandName,
        brandLogoUrl: presentationBrandLogo,
        format: presentationFormat,
      });

      const orderPrefix = metadata?.orderNumber ? `${metadata.orderNumber}_` : '';
      const formatTag = presentationFormat === 'mobile' ? 'WhatsApp_9-16' : 'Desktop_Wide';
      const link = document.createElement('a');
      link.href = presentationJpg;
      link.download = `${orderPrefix}3D_Mockup_${formatTag}.jpg`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);

      toast.success(
        presentationFormat === 'mobile'
          ? 'WhatsApp (1080×1920) JPG downloaded!'
          : 'Desktop Presentation Board (2400×1600) JPG downloaded!'
      );
      setExportMockupStatus('Presentation Board JPG downloaded!');
      setTimeout(() => {
        setIsExportingMockup(false);
        setExportMockupStatus('');
      }, 2000);
    } catch (err) {
      console.error('Failed to export presentation board:', err);
      toast.error('Failed to generate presentation board.');
      setIsExportingMockup(false);
      setExportMockupStatus('');
    }
  };

  const handleSnapshotCurrentView = () => {
    if (!threeDRef.current) return;
    const dataUrl = threeDRef.current.captureCurrentView();
    if (!dataUrl) return;

    const orderPrefix = metadata?.orderNumber ? `${metadata.orderNumber}_` : '';
    const link = document.createElement('a');
    link.href = dataUrl;
    link.download = `${orderPrefix}3D_Mockup_View.jpg`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    toast.success('Snapshot JPG downloaded!');
  };

  const handleTextTextureUpload = (textType: 'name' | 'number', e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
      const url = event.target?.result as string;
      // Pre-load into texture cache for instant canvas rendering
      const img = new Image();
      img.onload = () => {
        textureCache.current.set(url, img);
        setPrefTrigger(prev => prev + 1);
      };
      img.src = url;
      // Update config with texture URL and default offsets
      const configKey = textType === 'name' ? 'nameConfig' : 'numberConfig';
      const targetTab = (activeTab === 'threeD' ? 'front' : activeTab === 'dual' ? dualActivePanel : activeTab) as 'front' | 'back' | 'sleeveLeft' | 'sleeveRight' | 'a4Print';
      undoableConfigChange({
        ...designConfig,
        [targetTab]: {
          ...activePanel,
          [configKey]: {
            ...activePanel[configKey],
            fillType: 'texture' as const,
            textureUrl: url,
            textureOffsetX: 50,
            textureOffsetY: 50,
            textureScale: 1.0
          }
        }
      });
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const updateTextConfig = (textType: 'name' | 'number' | 'sizeTag', fields: Partial<TextConfig>) => {
    const configKey = textType === 'name' ? 'nameConfig' : textType === 'number' ? 'numberConfig' : 'sizeTagConfig';
    const nextFields: Partial<TextConfig> = { ...fields };
    if (fields.fontFamily && isLegacyIndicFont(fields.fontFamily)) {
      if (nextFields.caseType === undefined) nextFields.caseType = 'normal';
      if (nextFields.letterSpacing === undefined) nextFields.letterSpacing = 0;
    }
    updateActivePanel({
      [configKey]: {
        ...(activePanel[configKey] || { enabled: true, yPos: 4, fontSize: 34, color: '#ff1744', strokeColor: '#000000', strokeWidth: textType === 'name' ? 1.8 : textType === 'number' ? 0.7 : 3, fontFamily: 'OldSport02AthleticNcv-E0gj', maxW: textType === 'name' ? 11 : textType === 'number' ? 9 : 10, caseType: 'uppercase', effect: 'none' }),
        ...nextFields
      }
    });
  };

  const updateLogoConfig = (logoType: 'leftChest' | 'rightChest' | 'torso' | 'bottomLeft', fields: Partial<LogoConfig>) => {
    const configKey = logoType === 'leftChest' ? 'leftChestLogo' 
      : logoType === 'rightChest' ? 'rightChestLogo' 
      : logoType === 'torso' ? 'torsoLogo'
      : 'bottomLeftLogo';
    const defaultW = logoType === 'bottomLeft' ? 2.0 : logoType === 'torso' ? 8.5 : 3.5;
    const defaultH = logoType === 'bottomLeft' ? 2.0 : logoType === 'torso' ? 2.6 : 3.5;
    const defaultX = logoType === 'leftChest' ? 15.0 
      : logoType === 'rightChest' ? 7.0 
      : logoType === 'torso' ? 11.0 
      : 3.5;
    const defaultY = logoType === 'torso' ? 13.3 
      : logoType === 'bottomLeft' ? (physicalHeight - 4.0) 
      : 8.5;

    const current = activePanel[configKey] || {
      enabled: false,
      uploadedUrl: null,
      width: defaultW,
      height: defaultH,
      xPos: defaultX,
      yPos: defaultY,
      lockAspectRatio: true
    };

    let updated = { ...current, ...fields };

    // Aspect ratio locking logic: if lockAspectRatio is true and we're scaling width or height,
    // we scale the other dimension proportionally.
    const isLocked = updated.lockAspectRatio ?? true;
    if (isLocked) {
      if (fields.width !== undefined && fields.height === undefined && fields.width !== current.width && current.width > 0) {
        const ratio = current.height / current.width;
        updated.height = parseFloat((fields.width * ratio).toFixed(2));
      } else if (fields.height !== undefined && fields.width === undefined && fields.height !== current.height && current.height > 0) {
        const ratio = current.width / current.height;
        updated.width = parseFloat((fields.height * ratio).toFixed(2));
      }
    }

    updateActivePanel({
      [configKey]: updated
    });
  };

  const updateBackgroundConfig = (fields: Partial<{ bgWidth: number; bgHeight: number; bgX: number; bgY: number; bgLockAspectRatio: boolean; bgRotation: number; bgFlipX: boolean; bgFlipY: boolean; bgOpacity: number }>) => {
    const targetTab = activeTab === 'threeD' ? 'front' : activeTab === 'dual' ? dualActivePanel : activeTab;
    const defaultW = targetTab === 'a4Print' ? 10 : targetTab === 'collar' ? 18 : targetTab.startsWith('sleeve') ? 19 : physicalWidth;
    const defaultH = targetTab === 'a4Print' ? 11 : targetTab === 'collar' ? 4.5 : targetTab.startsWith('sleeve') ? (previewSleeveType === 'full' ? 25 : 11) : physicalHeight;
    const current = {
      bgWidth: activePanel.bgWidth ?? defaultW,
      bgHeight: activePanel.bgHeight ?? defaultH,
      bgX: activePanel.bgX ?? 0,
      bgY: activePanel.bgY ?? 0,
      bgLockAspectRatio: activePanel.bgLockAspectRatio ?? true
    };

    let updated = { ...current, ...fields };

    const isLocked = updated.bgLockAspectRatio;
    if (isLocked) {
      if (fields.bgWidth !== undefined && fields.bgHeight === undefined && current.bgWidth > 0) {
        const ratio = current.bgHeight / current.bgWidth;
        updated.bgHeight = parseFloat((fields.bgWidth * ratio).toFixed(2));
      } else if (fields.bgHeight !== undefined && fields.bgWidth === undefined && current.bgHeight > 0) {
        const ratio = current.bgWidth / current.bgHeight;
        updated.bgWidth = parseFloat((fields.bgHeight * ratio).toFixed(2));
      }
    }

    updateActivePanel(updated);
  };

  const getActivePanelPhysicalBounds = () => {
    const targetTab = activeTab === 'threeD' ? 'front' : activeTab === 'dual' ? dualActivePanel : activeTab;
    const panelDimW = targetTab === 'a4Print' ? 10 : targetTab === 'collar' ? 18 : targetTab.startsWith('sleeve') ? 19 : physicalWidth;
    const panelDimH = targetTab === 'a4Print' ? 11 : targetTab === 'collar' ? 4.5 : targetTab.startsWith('sleeve') ? (previewSleeveType === 'full' ? 25 : 11) : physicalHeight;
    return { panelDimW, panelDimH };
  };

  const snapPanelArtwork = (
    mode:
      | 'contain'
      | 'cover'
      | 'stretch'
      | 'dpi100'
      | 'topLeft'
      | 'topCenter'
      | 'topRight'
      | 'midLeft'
      | 'center'
      | 'midRight'
      | 'botLeft'
      | 'botCenter'
      | 'botRight'
  ) => {
    const { panelDimW, panelDimH } = getActivePanelPhysicalBounds();
    const bgUrl = activePanel.generatedImage;
    const imgObj = bgUrl ? logoImagesRef.current[bgUrl] : undefined;
    const natW = imgObj?.naturalWidth || 0;
    const natH = imgObj?.naturalHeight || 0;

    let bgW = activePanel.bgWidth ?? panelDimW;
    let bgH = activePanel.bgHeight ?? panelDimH;
    let bgX = activePanel.bgX ?? 0;
    let bgY = activePanel.bgY ?? 0;

    if (mode === 'contain' || mode === 'cover') {
      const ratio = natW > 0 && natH > 0 ? natW / natH : bgH > 0 ? bgW / bgH : panelDimW / panelDimH;
      const panelRatio = panelDimW / panelDimH;
      if (mode === 'contain') {
        if (ratio > panelRatio) {
          bgW = panelDimW;
          bgH = panelDimW / ratio;
        } else {
          bgH = panelDimH;
          bgW = panelDimH * ratio;
        }
      } else {
        if (ratio > panelRatio) {
          bgH = panelDimH;
          bgW = panelDimH * ratio;
        } else {
          bgW = panelDimW;
          bgH = panelDimW / ratio;
        }
      }
      bgX = (panelDimW - bgW) / 2;
      bgY = (panelDimH - bgH) / 2;
    } else if (mode === 'stretch') {
      bgW = panelDimW;
      bgH = panelDimH;
      bgX = 0;
      bgY = 0;
    } else if (mode === 'dpi100') {
      if (natW > 0 && natH > 0) {
        bgW = natW / 300;
        bgH = natH / 300;
      } else {
        bgW = panelDimW;
        bgH = panelDimH;
      }
      bgX = (panelDimW - bgW) / 2;
      bgY = (panelDimH - bgH) / 2;
    } else {
      if (mode === 'topLeft' || mode === 'midLeft' || mode === 'botLeft') bgX = 0;
      else if (mode === 'topCenter' || mode === 'center' || mode === 'botCenter') bgX = (panelDimW - bgW) / 2;
      else bgX = panelDimW - bgW;

      if (mode === 'topLeft' || mode === 'topCenter' || mode === 'topRight') bgY = 0;
      else if (mode === 'midLeft' || mode === 'center' || mode === 'midRight') bgY = (panelDimH - bgH) / 2;
      else bgY = panelDimH - bgH;
    }

    updateActivePanel({
      bgWidth: parseFloat(bgW.toFixed(2)),
      bgHeight: parseFloat(bgH.toFixed(2)),
      bgX: parseFloat(bgX.toFixed(2)),
      bgY: parseFloat(bgY.toFixed(2)),
    });
  };

  const scalePanelArtwork = (pct: number) => {
    const { panelDimW, panelDimH } = getActivePanelPhysicalBounds();
    const curW = activePanel.bgWidth ?? panelDimW;
    const curH = activePanel.bgHeight ?? panelDimH;
    const curX = activePanel.bgX ?? 0;
    const curY = activePanel.bgY ?? 0;
    const centerX = curX + curW / 2;
    const centerY = curY + curH / 2;

    const bgUrl = activePanel.generatedImage;
    const imgObj = bgUrl ? logoImagesRef.current[bgUrl] : undefined;
    const ratio =
      imgObj && imgObj.naturalWidth > 0 && imgObj.naturalHeight > 0
        ? imgObj.naturalHeight / imgObj.naturalWidth
        : curW > 0
          ? curH / curW
          : panelDimH / panelDimW;

    const newW = Math.max(0.5, (panelDimW * pct) / 100);
    const newH = Math.max(0.5, newW * ratio);
    const newX = centerX - newW / 2;
    const newY = centerY - newH / 2;

    updateActivePanel({
      bgWidth: parseFloat(newW.toFixed(2)),
      bgHeight: parseFloat(newH.toFixed(2)),
      bgX: parseFloat(newX.toFixed(2)),
      bgY: parseFloat(newY.toFixed(2)),
    });
  };

  const nudgePanelArtwork = (dx: number, dy: number) => {
    const curX = activePanel.bgX ?? 0;
    const curY = activePanel.bgY ?? 0;
    updateActivePanel({
      bgX: parseFloat((curX + dx).toFixed(2)),
      bgY: parseFloat((curY + dy).toFixed(2)),
    });
  };

  const handleSleeveTypeChange = (newType: 'half' | 'full') => {
    setPreviewSleeveType(newType);

    const oldType = newType === 'half' ? 'full' : 'half';
    const oldVert = [9.5];
    const oldHoriz = oldType === 'half' ? [8.0] : [9.0];
    const newVert = [9.5];
    const newHoriz = newType === 'half' ? [8.0] : [9.0];

    const arraysEqual = (a: number[], b: number[]) => {
      if (!a || !b) return false;
      if (a.length !== b.length) return false;
      for (let i = 0; i < a.length; i++) {
        if (a[i] !== b[i]) return false;
      }
      return true;
    };

    const shouldUpdateGuidelines = (g: any) => {
      if (!g) return true;
      const vert = g.vertical || [];
      const horiz = g.horizontal || [];
      if (vert.length === 0 && horiz.length === 0) return true;
      if (arraysEqual(vert, oldVert) && arraysEqual(horiz, oldHoriz)) return true;
      return false;
    };

    let updated = { ...designConfig };
    let modified = false;

    if (designConfig.sleeveLeft) {
      const g = designConfig.sleeveLeft.guidelines;
      if (shouldUpdateGuidelines(g)) {
        updated.sleeveLeft = {
          ...designConfig.sleeveLeft,
          guidelines: { vertical: newVert, horizontal: newHoriz }
        };
        modified = true;
      }
    }

    if (designConfig.sleeveRight) {
      const g = designConfig.sleeveRight.guidelines;
      if (shouldUpdateGuidelines(g)) {
        updated.sleeveRight = {
          ...designConfig.sleeveRight,
          guidelines: { vertical: newVert, horizontal: newHoriz }
        };
        modified = true;
      }
    }

    if (modified) {
      onDesignConfigChange(updated);
    }
  };

  // Parameters-based Canvas Drawing Helper for both 2D and 3D
  const renderPanelToCanvas = (
    panelKey: 'front' | 'back' | 'sleeveLeft' | 'sleeveRight' | 'a4Print' | 'collar',
    ctx: CanvasRenderingContext2D,
    customWidth: number,
    customHeight: number,
    customScale: number,
    is3DPreview: boolean = false
  ) => {
    const panel = (designConfig[panelKey as keyof ArtDesignConfig] || activePanel) as PanelConfig;
    if (!panel) return;

    const width = customWidth;
    const height = customHeight;
    const scale = customScale;

    // Resolve physical panel properties for correct mapping size
    const sizeConf = defaultSizes["40"];
    let physicalW = 15;
    let physicalH = 21;
    if (panelKey === 'front' || panelKey === 'back') {
      physicalW = sizeConf[panelKey].w;
      physicalH = sizeConf[panelKey].h;
    } else if (panelKey === 'sleeveLeft' || panelKey === 'sleeveRight') {
      const isFull = previewSleeveType === 'full';
      physicalW = isFull ? sizeConf.full.w : sizeConf.half.w;
      physicalH = isFull ? sizeConf.full.h : sizeConf.half.h;
    } else if (panelKey === 'a4Print') {
      physicalW = 10;
      physicalH = 11;
    } else if (panelKey === 'collar') {
      physicalW = 18;
      physicalH = 4.5;
    }

    const drawTechnicalMarks = (ctx: CanvasRenderingContext2D) => {
      if (is3DPreview) return; // Skip technical marks in 3D preview
      const savedCenter = localStorage.getItem('fivenest_pref_center_marks');
      let centerMarks = true;
      if (savedCenter !== null) {
        try { centerMarks = JSON.parse(savedCenter); } catch (e) {}
      }
      const savedWater = localStorage.getItem('fivenest_pref_size_watermarks');
      let sizeWatermarks = true;
      if (savedWater !== null) {
        try { sizeWatermarks = JSON.parse(savedWater); } catch (e) {}
      }

      const stroke3ptPx = Math.max(1, Math.round((3 / 72) * scale));

      if (centerMarks && panelKey !== 'a4Print' && panelKey !== 'collar') {
        ctx.save();
        ctx.shadowColor = 'transparent';

        // FIXED PHYSICAL SIZE: 0.1" wide x 0.25" tall, same on ALL panels (size 18-60, front/sleeve)
        // Always compute from physicalW so 0.1" is the same proportion regardless of tab/sleeve switch
        const pxPerInch = width / physicalW; // canvas pixels per inch for THIS panel
        const wPx = Math.round(0.1 * pxPerInch);
        const hPx = Math.round(0.25 * pxPerInch);
        const leftEdgeXPx = Math.round(width / 2 - wPx / 2);

        // White 3pt outside stroke for technical center marks
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = stroke3ptPx;
        ctx.strokeRect(leftEdgeXPx - stroke3ptPx / 2, 0, wPx + stroke3ptPx, hPx + stroke3ptPx / 2);
        ctx.strokeRect(leftEdgeXPx - stroke3ptPx / 2, height - hPx - stroke3ptPx / 2, wPx + stroke3ptPx, hPx + stroke3ptPx / 2);

        // Top & Bottom center solid patch in Red
        ctx.fillStyle = '#ff1744';
        ctx.fillRect(leftEdgeXPx, 0, wPx, hPx);
        ctx.fillRect(leftEdgeXPx, height - hPx, wPx, hPx);
        ctx.restore();
      }

      if (sizeWatermarks && panelKey !== 'a4Print' && panelKey !== 'collar') {
        ctx.save();
        // FIXED 14pt text size — same physical size on ALL panels
        const pxPerInch = width / physicalW;
        const fontSizePx = Math.round((14 / 72) * pxPerInch);
        ctx.font = `bold ${fontSizePx}px system-ui`;
        ctx.shadowColor = 'transparent';

        const offset = Math.round(0.04 * pxPerInch);

        // Sleeve Style on top-right of Back panel
        if (panelKey === 'back') {
          ctx.textAlign = 'right';
          ctx.textBaseline = 'top';
          const isRaglan = metadata?.raglanStyle ?? false;
          const typeStr = previewSleeveType === 'full'
            ? (isRaglan ? 'RAGLAN FULL' : 'FULL')
            : (isRaglan ? 'RAGLAN HALF' : 'HALF');

          // White 3pt outside stroke
          ctx.lineJoin = 'round';
          ctx.lineCap = 'round';
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = stroke3ptPx * 2;
          ctx.strokeText(typeStr, width - offset, offset);

          // Red Fill
          ctx.fillStyle = '#ff1744';
          ctx.fillText(typeStr, width - offset, offset);
        }

        // Sleeve Direction label on top-right of Sleeve panels
        if (panelKey === 'sleeveLeft' || panelKey === 'sleeveRight') {
          ctx.textAlign = 'right';
          ctx.textBaseline = 'top';
          const dirStr = panelKey === 'sleeveLeft' ? 'LEFT' : 'RIGHT';

          // White 3pt outside stroke
          ctx.lineJoin = 'round';
          ctx.lineCap = 'round';
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = stroke3ptPx * 2;
          ctx.strokeText(dirStr, width - offset, offset);

          // Red Fill
          ctx.fillStyle = '#ff1744';
          ctx.fillText(dirStr, width - offset, offset);
        }
        ctx.restore();
      }
    };

    const drawTexts = (ctx: CanvasRenderingContext2D) => {
      const drawSingleText = (text: string, conf: TextConfig, textX: number, textY: number, maxLimitPx: number, layerKey?: 'name' | 'number') => {
        ctx.save();
        const fontSizePx = Math.round((conf.fontSize / 30) * height);
        const weightStr = conf.fontWeight === 'bold' ? 'bold ' : '';
        const isBarcelona = (conf.fontFamily || '').toLowerCase().includes('barcelona');
        const fontFallbacks = isBarcelona 
          ? '"Barcelona_2013_HD", "barcelona_2013_by_hd", "Barcelona 2013 HD", sans-serif' 
          : 'sans-serif';
        ctx.font = `${weightStr}${fontSizePx}px "${conf.fontFamily}", ${fontFallbacks}`;
        
        const align = conf.align || 'center';
        ctx.textAlign = align;
        ctx.textBaseline = 'middle';

        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';

        // Calculate all active strokes and cumulative line widths for concentric outlines
        const activeStrokes = getEffectiveStrokes(conf).filter(s => (s.width ?? 0) > 0);
        let runningWidth = 0;
        const cumulativeStrokes = activeStrokes.map(s => {
          runningWidth += s.width;
          return {
            ...s,
            cumulativePx: (runningWidth / 50) * fontSizePx,
          };
        });

        // Reset ctx.letterSpacing so browser quirks don't affect text measurement or rendering
        if ('letterSpacing' in ctx) {
          (ctx as any).letterSpacing = '0px';
        }

        const displayName = resolveCanvasDisplayText(text, conf.caseType, conf.fontFamily);
        if (!displayName) {
          ctx.restore();
          return;
        }

        // Horizontal stretch / condense scale factor:
        // Default: 1.10 (+10% stretched width) for Name; 0.90 (-10% condensed width) for Number
        const defaultScaleX = layerKey === 'name' ? 1.10 : layerKey === 'number' ? 0.90 : 1.0;
        const scaleX = conf.scaleX !== undefined ? conf.scaleX : defaultScaleX;

        const preserveShaped = shouldPreserveShapedTextRun(displayName, conf.fontFamily);
        const chars = splitCanvasGraphemes(displayName);
        const charWidths = chars.map(c => ctx.measureText(c).width * scaleX);
        const shapedTextW = ctx.measureText(displayName).width * scaleX;
        const spacingPx = (!preserveShaped && conf.letterSpacing && conf.letterSpacing > 0)
          ? Math.round(conf.letterSpacing * scale)
          : 0;
        const rawTextW = (spacingPx <= 0 && !conf.isVertical && conf.effect !== 'arch')
          ? shapedTextW
          : charWidths.reduce((sum, w) => sum + w, 0);
        const totalSpacing = Math.max(0, chars.length - 1) * spacingPx;
        const totalTextW = rawTextW + totalSpacing;

        // Calculate target X position based on alignment for straight text vs arch
        let targetX = textX;
        if (conf.effect !== 'arch' && conf.xPos === undefined) {
          if (align === 'left') {
            targetX = (width / 2) - (maxLimitPx / 2);
          } else if (align === 'right') {
            targetX = (width / 2) + (maxLimitPx / 2);
          }
        }

        // Apply drop shadow effect
        if (conf.effect === 'shadow') {
          ctx.shadowColor = 'rgba(0, 0, 0, 0.6)';
          ctx.shadowBlur = 8;
          ctx.shadowOffsetX = 3;
          ctx.shadowOffsetY = 3;
        }

        // Compute bounding box for interactive selection and cyan highlight box
        const maxStrokePx = cumulativeStrokes.length > 0
          ? cumulativeStrokes[cumulativeStrokes.length - 1].cumulativePx
          : 0;

        let actualAscent = fontSizePx * 0.45;
        let actualDescent = fontSizePx * 0.45;
        try {
          const tm = ctx.measureText(displayName);
          if (
            typeof tm.actualBoundingBoxAscent === 'number' &&
            typeof tm.actualBoundingBoxDescent === 'number' &&
            (tm.actualBoundingBoxAscent + tm.actualBoundingBoxDescent) > 0
          ) {
            actualAscent = tm.actualBoundingBoxAscent;
            actualDescent = tm.actualBoundingBoxDescent;
          }
        } catch (e) {}

        const strokePos = conf.strokePosition || 'outside';
        const strokePad = strokePos === 'inside' ? 0 : maxStrokePx;
        const totalAscent = actualAscent + strokePad;
        const totalDescent = actualDescent + strokePad;

        const isVertical = !!conf.isVertical;
        const vAlign = conf.verticalAlign || 'top';
        const charStep = fontSizePx * 1.08;
        const vertSpacing = spacingPx;
        const totalColumnH = (chars.length * charStep) + (Math.max(0, chars.length - 1) * vertSpacing);
        const maxCharW = Math.max(...chars.map(c => ctx.measureText(c).width * scaleX), fontSizePx * 0.6);
        const maxLimitHPx = ((conf.maxH ?? 18) / physicalH) * height;
        const vertFitRatio = totalColumnH > maxLimitHPx ? (maxLimitHPx / totalColumnH) : 1;
        const effCharStep = charStep * vertFitRatio;
        const effVertSpacing = vertSpacing * vertFitRatio;
        const effTotalColumnH = totalColumnH * vertFitRatio;

        let boundsW = Math.min(totalTextW, maxLimitPx) + (strokePad * 2);
        let boundsH = totalAscent + totalDescent;
        let boxX = targetX;
        let boxY = textY - totalAscent;

        if (isVertical) {
          boundsW = (maxCharW * vertFitRatio) + (strokePad * 2);
          boundsH = effTotalColumnH + (strokePad * 2);
          boxX = targetX - boundsW / 2;
          if (vAlign === 'bottom') {
            boxY = textY - effTotalColumnH - strokePad;
          } else if (vAlign === 'center') {
            boxY = textY - (effTotalColumnH / 2) - strokePad;
          } else {
            // 'top'
            boxY = textY - strokePad;
          }
        } else if (conf.effect === 'arch') {
          const curveAmount = Math.max(5, Math.min(100, conf.curveAmount ?? 35));
          const radius = Math.max(fontSizePx * 1.5, height * (16 / curveAmount));
          const halfSpanAngle = Math.min(Math.PI / 2, (totalTextW / 2) / radius);
          boundsW = Math.min(maxLimitPx, Math.max(totalTextW * 0.7, 2 * radius * Math.sin(halfSpanAngle) + fontSizePx)) + (strokePad * 2);
          const dropY = radius * (1 - Math.cos(halfSpanAngle));
          boundsH = (totalAscent + totalDescent) + dropY;
          boxX = targetX - boundsW / 2;
          boxY = textY - totalAscent;
        } else {
          if (align === 'center') {
            boxX = targetX - boundsW / 2;
          } else if (align === 'right') {
            boxX = targetX - boundsW;
          }
        }

        if (layerKey) {
          const panelSpecificKey = `${panelKey}-${layerKey}`;
          textBoundingBoxesRef.current[panelSpecificKey] = {
            x: boxX,
            y: boxY,
            w: boundsW,
            h: boundsH
          };
          textBoundingBoxesRef.current[layerKey] = {
            x: boxX,
            y: boxY,
            w: boundsW,
            h: boundsH
          };

          // Synchronize live size & position metrics (in inches) for the active layer
          const targetPanelFocus = activeTab === 'dual' ? dualActivePanel : activeTab;
          const currentActive = activeTextLayer || (panel.nameConfig?.enabled ? 'name' : panel.numberConfig?.enabled ? 'number' : 'name');
          if (panelKey === targetPanelFocus && layerKey === currentActive) {
            const pxPerInW = width / physicalW;
            const pxPerInH = height / physicalH;
            const liveW = Number((boundsW / pxPerInW).toFixed(1));
            const liveH = Number((boundsH / pxPerInH).toFixed(1));
            const liveX = Number(((boxX + boundsW / 2) / pxPerInW).toFixed(1));
            const liveY = Number(((boxY + boundsH / 2) / pxPerInH).toFixed(1));

            if (
              liveMetricsRef.current.w !== liveW ||
              liveMetricsRef.current.h !== liveH ||
              liveMetricsRef.current.x !== liveX ||
              liveMetricsRef.current.y !== liveY ||
              liveMetricsRef.current.layer !== layerKey
            ) {
              liveMetricsRef.current = { w: liveW, h: liveH, x: liveX, y: liveY, layer: layerKey };
              setTimeout(() => {
                setLiveTextMetrics({ w: liveW, h: liveH, x: liveX, y: liveY, layer: layerKey });
              }, 0);
            }
          }
        }

        // Calculate text fill style (Solid, Gradient, or Texture Pattern)
        const getTextFill = (bW: number, bH: number): string | CanvasGradient | CanvasPattern => {
          if (conf.fillType === 'gradient') {
            const stops = (conf.gradientStops && conf.gradientStops.length >= 2)
              ? conf.gradientStops
              : [conf.gradientColor1 || conf.color || '#00f0ff', conf.gradientColor2 || '#ff0055'];
            const dir = conf.gradientDirection || 'vertical';
            let grad: CanvasGradient;

            if (dir === 'horizontal') {
              grad = ctx.createLinearGradient(-bW / 2, 0, bW / 2, 0);
            } else if (dir === 'radial') {
              grad = ctx.createRadialGradient(0, 0, 2, 0, 0, bH);
            } else if (dir === 'diagonal') {
              grad = ctx.createLinearGradient(-bW / 2, -bH / 2, bW / 2, bH / 2);
            } else {
              // vertical (default)
              grad = ctx.createLinearGradient(0, -bH / 2, 0, bH / 2);
            }
            
            stops.forEach((color, idx) => {
              const offset = idx / Math.max(1, stops.length - 1);
              grad.addColorStop(offset, color);
            });
            return grad;
          }

          if (conf.fillType === 'texture' && conf.textureUrl) {
            const cached = textureCache.current.get(conf.textureUrl);
            if (cached && cached.complete && cached.naturalWidth > 0) {
              try {
                const scale = conf.textureScale || 1.0;
                const patternCanvas = document.createElement('canvas');
                const scaledW = Math.max(1, Math.round(cached.naturalWidth * scale));
                const scaledH = Math.max(1, Math.round(cached.naturalHeight * scale));
                patternCanvas.width = scaledW;
                patternCanvas.height = scaledH;
                const patCtx = patternCanvas.getContext('2d')!;
                patCtx.drawImage(cached, 0, 0, scaledW, scaledH);
                const pattern = ctx.createPattern(patternCanvas, 'repeat');
                if (pattern) {
                  const offsetX = ((conf.textureOffsetX ?? 50) / 100) * scaledW;
                  const offsetY = ((conf.textureOffsetY ?? 50) / 100) * scaledH;
                  const matrix = new DOMMatrix();
                  matrix.e = -offsetX;
                  matrix.f = -offsetY;
                  pattern.setTransform(matrix);
                  return pattern;
                }
              } catch (err) {}
            } else if (!cached) {
              const img = new Image();
              img.crossOrigin = 'anonymous';
              img.onload = () => {
                textureCache.current.set(conf.textureUrl!, img);
                setPrefTrigger(prev => prev + 1);
              };
              img.src = conf.textureUrl;
              textureCache.current.set(conf.textureUrl, img);
            }
          }

          return conf.color || '#ffffff';
        };

        const activeFillStyle = getTextFill(boundsW, fontSizePx);

        // Reusable helper to render text with Outside, Inside, or Center stroke
        const renderTextWithStroke = (
          targetCtx: CanvasRenderingContext2D,
          str: string,
          x: number,
          y: number,
          pos: 'outside' | 'inside' | 'center',
          strW: number
        ) => {
          if (cumulativeStrokes.length === 0) {
            targetCtx.fillStyle = activeFillStyle;
            targetCtx.fillText(str, x, y);
            return;
          }

          if (pos === 'inside') {
            // Inside Stroke: Render fill, then stroke with source-atop clipping on offscreen canvas
            const pad = Math.max(16, Math.ceil(runningWidth * 2));
            const offW = Math.max(2, Math.ceil(strW + pad * 2));
            const offH = Math.max(2, Math.ceil(fontSizePx * 1.6 + pad * 2));
            const offCanvas = document.createElement('canvas');
            offCanvas.width = offW;
            offCanvas.height = offH;
            const offCtx = offCanvas.getContext('2d');
            if (offCtx) {
              offCtx.font = targetCtx.font;
              offCtx.textAlign = 'center';
              offCtx.textBaseline = 'middle';
              offCtx.lineJoin = 'round';
              offCtx.lineCap = 'round';
              const ox = offW / 2;
              const oy = offH / 2;

              // 1. Draw fill first
              offCtx.fillStyle = activeFillStyle;
              offCtx.fillText(str, ox, oy);

              // 2. Stroke with source-atop (keeps stroke strictly inside text glyphs)
              offCtx.globalCompositeOperation = 'source-atop';
              for (let sIdx = cumulativeStrokes.length - 1; sIdx >= 0; sIdx--) {
                const s = cumulativeStrokes[sIdx];
                offCtx.strokeStyle = getStrokeFillStyle(offCtx, s, strW, fontSizePx, '#000000');
                offCtx.lineWidth = s.cumulativePx * 2;
                offCtx.strokeText(str, ox, oy);
              }

              // 3. Draw onto target context with exact alignment offset
              let drawOffX = x - ox;
              if (targetCtx.textAlign === 'left') {
                drawOffX = x - (ox - strW / 2);
              } else if (targetCtx.textAlign === 'right') {
                drawOffX = x - (ox + strW / 2);
              }
              targetCtx.drawImage(offCanvas, drawOffX, y - oy);
            } else {
              targetCtx.fillStyle = activeFillStyle;
              targetCtx.fillText(str, x, y);
            }
          } else if (pos === 'center') {
            // Center Stroke: fill first, then stroke with exact lineWidth
            targetCtx.fillStyle = activeFillStyle;
            targetCtx.fillText(str, x, y);
            for (let sIdx = cumulativeStrokes.length - 1; sIdx >= 0; sIdx--) {
              const s = cumulativeStrokes[sIdx];
              targetCtx.strokeStyle = getStrokeFillStyle(targetCtx, s, strW, fontSizePx, '#000000');
              targetCtx.lineWidth = s.cumulativePx;
              targetCtx.strokeText(str, x, y);
            }
          } else {
            // Outside Stroke (default): stroke first with 2x width, then fill on top
            for (let sIdx = cumulativeStrokes.length - 1; sIdx >= 0; sIdx--) {
              const s = cumulativeStrokes[sIdx];
              targetCtx.strokeStyle = getStrokeFillStyle(targetCtx, s, strW, fontSizePx, '#000000');
              targetCtx.lineWidth = s.cumulativePx * 2;
              targetCtx.strokeText(str, x, y);
            }
            targetCtx.fillStyle = activeFillStyle;
            targetCtx.fillText(str, x, y);
          }
        };

        if (isVertical) {
          // Vertically typed text (stacked characters with top/center/bottom alignment)
          ctx.save();
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';

          for (let i = 0; i < chars.length; i++) {
            const char = chars[i];
            let charY = textY + (effCharStep / 2) + i * (effCharStep + effVertSpacing);
            if (vAlign === 'bottom') {
              charY = textY - effTotalColumnH + (effCharStep / 2) + i * (effCharStep + effVertSpacing);
            } else if (vAlign === 'center') {
              charY = textY - (effTotalColumnH / 2) + (effCharStep / 2) + i * (effCharStep + effVertSpacing);
            }

            ctx.save();
            ctx.translate(targetX, charY);
            const effScaleX = scaleX * vertFitRatio;
            const effScaleY = vertFitRatio;
            if (effScaleX !== 1 || effScaleY !== 1) {
              ctx.scale(effScaleX, effScaleY);
            }
            renderTextWithStroke(ctx, char, 0, 0, strokePos, maxCharW * vertFitRatio);
            ctx.restore();
          }
          ctx.restore();
        } else if (conf.effect === 'arch') {
          // Circular arched text bending concave (ends down)
          const curveAmount = Math.max(5, Math.min(100, conf.curveAmount ?? 35));
          const radius = Math.max(fontSizePx * 1.5, height * (16 / curveAmount));

          const fitRatio = totalTextW > maxLimitPx ? (maxLimitPx / totalTextW) : 1;
          const effSpacing = spacingPx * fitRatio;
          const effCharWidths = charWidths.map(w => w * fitRatio);
          const effTotalW = totalTextW * fitRatio;

          // Compute angle for each character based on actual character widths + spacing
          let runningDist = 0;
          const charAngles: number[] = [];
          for (let i = 0; i < chars.length; i++) {
            const cw = effCharWidths[i];
            const centerDist = runningDist + (cw / 2) - (effTotalW / 2);
            charAngles.push(centerDist / radius);
            runningDist += cw + effSpacing;
          }

          ctx.save();
          ctx.translate(targetX, textY + radius);
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';

          for (let i = 0; i < chars.length; i++) {
            const char = chars[i];
            const angle = charAngles[i];
            ctx.save();
            ctx.rotate(angle);
            const effScaleX = fitRatio * scaleX;
            if (effScaleX !== 1) {
              ctx.scale(effScaleX, 1);
            }
            renderTextWithStroke(ctx, char, 0, -radius, strokePos, fontSizePx * 1.5);
            ctx.restore();
          }
          ctx.restore();
        } else {
          // Standard straight text
          const fitRatio = totalTextW > maxLimitPx ? (maxLimitPx / totalTextW) : 1;
          const effScaleX = fitRatio * scaleX;
          const effTotalW = totalTextW * fitRatio;

          ctx.save();
          ctx.translate(targetX, textY);

          if (spacingPx <= 0) {
            ctx.textAlign = align;
            ctx.textBaseline = 'middle';
            if (effScaleX !== 1) {
              ctx.scale(effScaleX, 1);
            }
            renderTextWithStroke(ctx, displayName, 0, 0, strokePos, totalTextW);
          } else {
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            let startX = 0;
            if (align === 'center') {
              startX = -effTotalW / 2;
            } else if (align === 'right') {
              startX = -effTotalW;
            } else {
              startX = 0;
            }

            let currX = startX;
            const effSpacing = spacingPx * fitRatio;
            for (let i = 0; i < chars.length; i++) {
              const char = chars[i];
              const cw = charWidths[i] * fitRatio;
              const unscaledCw = ctx.measureText(char).width;
              const charCenterX = currX + cw / 2;
              ctx.save();
              ctx.translate(charCenterX, 0);
              if (effScaleX !== 1) {
                ctx.scale(effScaleX, 1);
              }
              renderTextWithStroke(ctx, char, 0, 0, strokePos, unscaledCw);
              ctx.restore();

              currX += cw + effSpacing;
            }
          }
          ctx.restore();
        }
        ctx.restore();
      };

      const hideOverlays = metadata?.blankKit ?? false;
      if (!hideOverlays && panel.nameConfig.enabled) {
        const textX = panel.nameConfig.xPos !== undefined ? (panel.nameConfig.xPos / 100) * width : width / 2;
        const maxLimitPx = ((panel.nameConfig.maxW ?? 11) / physicalW) * width;
        drawSingleText(previewName, panel.nameConfig, textX, (panel.nameConfig.yPos / 100) * height, maxLimitPx, 'name');
      }
      if (!hideOverlays && panel.numberConfig.enabled) {
        const textX = panel.numberConfig.xPos !== undefined ? (panel.numberConfig.xPos / 100) * width : width / 2;
        const maxLimitPx = ((panel.numberConfig.maxW ?? 9) / physicalW) * width;
        drawSingleText(previewNumber, panel.numberConfig, textX, (panel.numberConfig.yPos / 100) * height, maxLimitPx, 'number');
      }

      // Draw interactive Cyan Selection Box with 8 Control Handles around Active Selected Text Layer ONLY on target panel
      const targetPanelFocus = activeTab === 'dual' ? dualActivePanel : activeTab;
      if (!is3DPreview && activeTextLayer && panelKey === targetPanelFocus && panelKey !== 'sleeveLeft' && panelKey !== 'sleeveRight') {
        const specificKey = `${panelKey}-${activeTextLayer}`;
        const selectedBox = textBoundingBoxesRef.current[specificKey] || textBoundingBoxesRef.current[activeTextLayer];
        if (selectedBox) {
          ctx.save();
          ctx.strokeStyle = '#00e5ff';
          ctx.lineWidth = 1.5;
          ctx.setLineDash([5, 3]);

          const pad = 6;
          const bx = selectedBox.x - pad;
          const by = selectedBox.y - pad;
          const bw = selectedBox.w + pad * 2;
          const bh = selectedBox.h + pad * 2;

          // Dashed selection rectangle
          ctx.strokeRect(bx, by, bw, bh);
          ctx.setLineDash([]); // solid lines for handles

          // 8 Control Handles (white squares with cyan outline)
          const handles = [
            { x: bx, y: by },                        // TL
            { x: bx + bw / 2, y: by },               // TC
            { x: bx + bw, y: by },                   // TR
            { x: bx, y: by + bh / 2 },               // ML
            { x: bx + bw, y: by + bh / 2 },           // MR
            { x: bx, y: by + bh },                   // BL
            { x: bx + bw / 2, y: by + bh },            // BC
            { x: bx + bw, y: by + bh }                // BR
          ];

          handles.forEach(h => {
            ctx.fillStyle = '#ffffff';
            ctx.strokeStyle = '#00e5ff';
            ctx.lineWidth = 1.5;
            ctx.fillRect(h.x - 4, h.y - 4, 8, 8);
            ctx.strokeRect(h.x - 4, h.y - 4, 8, 8);
          });

          // Active Layer LIVE SIZE & POSITION (W, H, X, Y) - Minimized with curved corners, no layer text
          const pxPerInW = width / physicalW;
          const pxPerInH = height / physicalH;
          const liveWIn = (selectedBox.w / pxPerInW).toFixed(1);
          const liveHIn = (selectedBox.h / pxPerInH).toFixed(1);
          const liveXIn = ((selectedBox.x + selectedBox.w / 2) / pxPerInW).toFixed(1);
          const liveYIn = ((selectedBox.y + selectedBox.h / 2) / pxPerInH).toFixed(1);
          const badgeText = `W: ${liveWIn}"  H: ${liveHIn}"  |  X: ${liveXIn}"  Y: ${liveYIn}"`;
          
          ctx.font = '600 9px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
          const textW = ctx.measureText(badgeText).width;
          const badgeH = 16;
          const badgePadX = 6;
          const badgeW = Math.round(textW + badgePadX * 2);
          const badgeRadius = 4;
          const badgeX = bx;
          const badgeY = by >= 20 ? by - 19 : by + bh + 5;

          // Draw sleek curved badge background with subtle cyan accent border
          ctx.beginPath();
          if (typeof (ctx as any).roundRect === 'function') {
            (ctx as any).roundRect(badgeX, badgeY, badgeW, badgeH, badgeRadius);
          } else {
            ctx.moveTo(badgeX + badgeRadius, badgeY);
            ctx.lineTo(badgeX + badgeW - badgeRadius, badgeY);
            ctx.arcTo(badgeX + badgeW, badgeY, badgeX + badgeW, badgeY + badgeRadius, badgeRadius);
            ctx.lineTo(badgeX + badgeW, badgeY + badgeH - badgeRadius);
            ctx.arcTo(badgeX + badgeW, badgeY + badgeH, badgeX + badgeW - badgeRadius, badgeY + badgeH, badgeRadius);
            ctx.lineTo(badgeX + badgeRadius, badgeY + badgeH);
            ctx.arcTo(badgeX, badgeY + badgeH, badgeX, badgeY + badgeH - badgeRadius, badgeRadius);
            ctx.lineTo(badgeX, badgeY + badgeRadius);
            ctx.arcTo(badgeX, badgeY, badgeX + badgeRadius, badgeY, badgeRadius);
            ctx.closePath();
          }
          ctx.fillStyle = 'rgba(15, 23, 42, 0.90)';
          ctx.fill();
          ctx.strokeStyle = 'rgba(0, 229, 255, 0.7)';
          ctx.lineWidth = 1;
          ctx.stroke();

          // Render live dimensions & position
          ctx.fillStyle = '#ffffff';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(badgeText, badgeX + badgePadX, badgeY + badgeH / 2);

          ctx.restore();
        }
      }

      // Draw customizable Size Tag (Top Left) - skip for A4 and skip if 3D preview
      const sizeTagConf = panel.sizeTagConfig || { enabled: true, yPos: 4, fontSize: 26, color: '#ff1744', strokeColor: '#ffffff', strokeWidth: 3, fontFamily: 'OldSport02AthleticNcv-E0gj', maxW: 10, caseType: 'uppercase', effect: 'none', align: 'left' };
      if (!is3DPreview && sizeTagConf.enabled && panelKey !== 'a4Print') {
        ctx.save();
        // Use pxPerInch (physicalW-based) so size tag is SAME physical size on all panels
        const pxPerInch = width / physicalW;
        const fontSizePx = Math.round((sizeTagConf.fontSize / 72) * pxPerInch);
        ctx.font = `bold ${fontSizePx}px "${sizeTagConf.fontFamily}"`;
        
        const align = sizeTagConf.align || 'left';
        ctx.textAlign = align;
        ctx.textBaseline = 'top';
        ctx.lineJoin = 'round';

        const offsetPx = Math.round(0.06 * pxPerInch);
        
        let targetX = offsetPx;
        if (align === 'center') {
          targetX = width / 2;
        } else if (align === 'right') {
          targetX = width - offsetPx;
        }

        // Apply custom letter spacing and compensation offset
        let adjustedX = targetX;
        let spacingPx = 0;
        if (sizeTagConf.letterSpacing !== undefined) {
          spacingPx = Math.round(sizeTagConf.letterSpacing * pxPerInch);
          ctx.letterSpacing = `${spacingPx}px`;
          if (align === 'center') {
            adjustedX += spacingPx / 2;
          } else if (align === 'right') {
            adjustedX += spacingPx;
          }
        }

        if (sizeTagConf.effect === 'shadow') {
          ctx.shadowColor = 'rgba(0,0,0,0.6)';
          ctx.shadowBlur = 4;
          ctx.shadowOffsetX = 2;
          ctx.shadowOffsetY = 2;
        }

        const templateText = sizeTagConf.text || '{size}';
        const displayText = templateText.replace('{size}', "40");

        const sw = sizeTagConf.strokeWidth > 0 ? sizeTagConf.strokeWidth : 3;
        const swPx = Math.max(1, Math.round((sw / 72) * pxPerInch));

        ctx.strokeStyle = sizeTagConf.strokeColor || '#ffffff';
        ctx.lineWidth = swPx * 2;
        ctx.strokeText(displayText, adjustedX, offsetPx);

        ctx.fillStyle = sizeTagConf.color || '#ff1744';
        ctx.fillText(displayText, adjustedX, offsetPx);
        ctx.restore();
      }
    };

    const showRulers = !is3DPreview && rulersEnabled;
    const rulerOffset = showRulers ? Math.round(0.55 * scale) : 0;

    const drawRulersAndGrid = (ctx: CanvasRenderingContext2D) => {
      if (is3DPreview || !showRulers) return;

      const isLightMode = document.querySelector('.app-layout')?.classList.contains('light');

      ctx.save();
      ctx.shadowColor = 'transparent';

      // 1. Gridlines inside artwork area (offset by rulerOffset)
      let gridSpacing = 2;
      try {
        const savedG = localStorage.getItem('fivenest_pref_guideline_spacing');
        if (savedG !== null) gridSpacing = JSON.parse(savedG);
      } catch (e) {}
      ctx.strokeStyle = isLightMode ? 'rgba(0, 0, 0, 0.05)' : 'rgba(255, 255, 255, 0.06)';
      ctx.lineWidth = 0.5;
      ctx.setLineDash([Math.round(0.05 * scale), Math.round(0.05 * scale)]);
      for (let x = gridSpacing; x < physicalW; x += gridSpacing) {
        const xPx = rulerOffset + Math.round(x * scale);
        ctx.beginPath();
        ctx.moveTo(xPx, rulerOffset);
        ctx.lineTo(xPx, rulerOffset + height);
        ctx.stroke();
      }
      for (let y = gridSpacing; y < physicalH; y += gridSpacing) {
        const yPx = rulerOffset + Math.round(y * scale);
        ctx.beginPath();
        ctx.moveTo(rulerOffset, yPx);
        ctx.lineTo(rulerOffset + width, yPx);
        ctx.stroke();
      }
      ctx.setLineDash([]);

      // 2. Photoshop-style Ruler Background tracks & ticks
      const unitCfg = RULER_UNITS[rulerUnit] || RULER_UNITS['in'];
      const rulerBg = '#222222'; // Photoshop Dark Neutral Ruler
      const tickColor = '#e2e8f0'; // Crisp white/light gray
      const subTickColor = '#71717a'; // Sub-ticks
      const borderLineColor = '#141414';

      // Top Ruler track (0 .. rulerOffset y)
      ctx.fillStyle = rulerBg;
      ctx.fillRect(rulerOffset, 0, width, rulerOffset);

      // Left Ruler track (0 .. rulerOffset x)
      ctx.fillRect(0, rulerOffset, rulerOffset, height);

      // Top-Left Corner Junction Box (Clickable unit badge)
      ctx.fillStyle = '#181818';
      ctx.fillRect(0, 0, rulerOffset, rulerOffset);

      // Divider borders separating ruler from artwork area
      ctx.strokeStyle = borderLineColor;
      ctx.lineWidth = 1;
      ctx.beginPath();
      // Line under top ruler
      ctx.moveTo(0, rulerOffset);
      ctx.lineTo(rulerOffset + width, rulerOffset);
      // Line to right of left ruler
      ctx.moveTo(rulerOffset, 0);
      ctx.lineTo(rulerOffset, rulerOffset + height);
      ctx.stroke();

      // Corner junction text: Unit Symbol in FiveNest Orange
      ctx.fillStyle = '#E4572E';
      ctx.font = 'bold 8px Inter, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(unitCfg.symbol.toUpperCase(), rulerOffset / 2, rulerOffset / 2);

      // --- TOP RULER TICKS ---
      const totalUnitsX = unitCfg.fromInches(physicalW);
      const stepX = unitCfg.majorStep / unitCfg.subdivisions;
      // Smaller, crisp 7px font for unobtrusive scale numbers
      ctx.font = '600 7px Inter, -apple-system, system-ui, sans-serif';

      for (let u = 0; u <= totalUnitsX + 0.0001; u += stepX) {
        const inVal = unitCfg.toInches(u);
        const xPx = rulerOffset + Math.round(inVal * scale);
        if (xPx > rulerOffset + width) break;

        const isMajor = Math.abs(u % unitCfg.majorStep) < 0.001 || Math.abs(u % unitCfg.majorStep - unitCfg.majorStep) < 0.001;
        const isHalf = !isMajor && (Math.abs(u % (unitCfg.majorStep / 2)) < 0.001);
        const tickLen = isMajor ? 6 : isHalf ? 3.5 : 2;

        ctx.strokeStyle = isMajor ? tickColor : isHalf ? '#a1a1aa' : subTickColor;
        ctx.lineWidth = isMajor ? 1 : 0.5;
        ctx.beginPath();
        ctx.moveTo(xPx, rulerOffset - tickLen);
        ctx.lineTo(xPx, rulerOffset);
        ctx.stroke();

        // Write number exact before the bigger line (major tick)
        if (isMajor && u > 0) {
          ctx.fillStyle = tickColor;
          ctx.textAlign = 'right';
          ctx.textBaseline = 'top';
          ctx.fillText(Math.round(u).toString(), xPx - 2, 2);
        }
      }

      // --- LEFT RULER TICKS ---
      const totalUnitsY = unitCfg.fromInches(physicalH);
      const stepY = unitCfg.majorStep / unitCfg.subdivisions;

      for (let u = 0; u <= totalUnitsY + 0.0001; u += stepY) {
        const inVal = unitCfg.toInches(u);
        const yPx = rulerOffset + Math.round(inVal * scale);
        if (yPx > rulerOffset + height) break;

        const isMajor = Math.abs(u % unitCfg.majorStep) < 0.001 || Math.abs(u % unitCfg.majorStep - unitCfg.majorStep) < 0.001;
        const isHalf = !isMajor && (Math.abs(u % (unitCfg.majorStep / 2)) < 0.001);
        const tickLen = isMajor ? 6 : isHalf ? 3.5 : 2;

        ctx.strokeStyle = isMajor ? tickColor : isHalf ? '#a1a1aa' : subTickColor;
        ctx.lineWidth = isMajor ? 1 : 0.5;
        ctx.beginPath();
        ctx.moveTo(rulerOffset - tickLen, yPx);
        ctx.lineTo(rulerOffset, yPx);
        ctx.stroke();

        // Write number exact before the bigger line (major tick, above it)
        if (isMajor && u > 0) {
          ctx.fillStyle = tickColor;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'bottom';
          ctx.fillText(Math.round(u).toString(), 2, yPx - 2);
        }
      }

      // Note: Ruler crosshair readout is tracked in the status bar without forcing full bitmap canvas redraws on mousemove

      // 3. Custom Guidelines (Non-intrusive hairline cyan lines on artwork, sleek pips on rulers)
      if (showGuidelines) {
        const customGuides = panel.guidelines || { vertical: [], horizontal: [] };
        ctx.save();

        // A. VERTICAL GUIDELINES
        (customGuides.vertical || []).forEach((xVal, vIdx) => {
          // If this guideline is actively being moved, skip drawing it at its static position
          if (draggingGuide && !draggingGuide.isNew && draggingGuide.panelKey === panelKey && draggingGuide.type === 'vertical' && draggingGuide.originalIndex === vIdx) {
            return;
          }

          const rawPx = Math.abs(xVal - physicalW / 2) < 0.01 ? Math.round(width / 2) : Math.round(xVal * scale);
          const xPx = rulerOffset + rawPx;
          if (xPx >= rulerOffset && xPx <= rulerOffset + width) {
            // Crisp hairline dashed cyan line on panel artwork (ZERO text badges on the artboard)
            ctx.strokeStyle = 'rgba(0, 240, 255, 0.85)';
            ctx.lineWidth = 0.5;
            ctx.setLineDash([3, 3]);
            ctx.beginPath();
            ctx.moveTo(xPx, rulerOffset);
            ctx.lineTo(xPx, rulerOffset + height);
            ctx.stroke();

            // Subtle cyan triangle pip strictly inside top ruler (Photoshop style)
            ctx.setLineDash([]);
            ctx.fillStyle = '#00F0FF';
            ctx.beginPath();
            ctx.moveTo(xPx - 3, rulerOffset - 5.5);
            ctx.lineTo(xPx + 3, rulerOffset - 5.5);
            ctx.lineTo(xPx, rulerOffset - 1);
            ctx.closePath();
            ctx.fill();
          }
        });

        // B. HORIZONTAL GUIDELINES
        (customGuides.horizontal || []).forEach((yVal, hIdx) => {
          // If this guideline is actively being moved, skip drawing it at its static position
          if (draggingGuide && !draggingGuide.isNew && draggingGuide.panelKey === panelKey && draggingGuide.type === 'horizontal' && draggingGuide.originalIndex === hIdx) {
            return;
          }

          const yPx = rulerOffset + Math.round(yVal * scale);
          if (yPx >= rulerOffset && yPx <= rulerOffset + height) {
            // Crisp hairline dashed cyan line on panel artwork (ZERO text badges on the artboard)
            ctx.strokeStyle = 'rgba(0, 240, 255, 0.85)';
            ctx.lineWidth = 0.5;
            ctx.setLineDash([3, 3]);
            ctx.beginPath();
            ctx.moveTo(rulerOffset, yPx);
            ctx.lineTo(rulerOffset + width, yPx);
            ctx.stroke();

            // Subtle cyan triangle pip strictly inside left ruler (Photoshop style)
            ctx.setLineDash([]);
            ctx.fillStyle = '#00F0FF';
            ctx.beginPath();
            ctx.moveTo(rulerOffset - 5.5, yPx - 3);
            ctx.lineTo(rulerOffset - 5.5, yPx + 3);
            ctx.lineTo(rulerOffset - 1, yPx);
            ctx.closePath();
            ctx.fill();
          }
        });

        // C. ACTIVELY DRAGGED GUIDELINE PREVIEW
        if (draggingGuide && draggingGuide.panelKey === panelKey) {
          const isDeleting = draggingGuide.isDeleting;
          const activeColor = isDeleting ? '#FF1744' : '#00F0FF';

          if (draggingGuide.type === 'vertical') {
            const xPx = rulerOffset + Math.round(draggingGuide.currentValInches * scale);
            if (xPx >= rulerOffset && xPx <= rulerOffset + width) {
              ctx.strokeStyle = activeColor;
              ctx.lineWidth = 1;
              ctx.setLineDash(isDeleting ? [2, 2] : [4, 4]);
              ctx.beginPath();
              ctx.moveTo(xPx, rulerOffset);
              ctx.lineTo(xPx, rulerOffset + height);
              ctx.stroke();

              // Pip on top ruler
              ctx.setLineDash([]);
              ctx.fillStyle = activeColor;
              ctx.beginPath();
              ctx.moveTo(xPx - 3, rulerOffset - 6);
              ctx.lineTo(xPx + 3, rulerOffset - 6);
              ctx.lineTo(xPx, rulerOffset - 1);
              ctx.closePath();
              ctx.fill();
            }
          } else {
            const yPx = rulerOffset + Math.round(draggingGuide.currentValInches * scale);
            if (yPx >= rulerOffset && yPx <= rulerOffset + height) {
              ctx.strokeStyle = activeColor;
              ctx.lineWidth = 1;
              ctx.setLineDash(isDeleting ? [2, 2] : [4, 4]);
              ctx.beginPath();
              ctx.moveTo(rulerOffset, yPx);
              ctx.lineTo(rulerOffset + width, yPx);
              ctx.stroke();

              // Pip on left ruler
              ctx.setLineDash([]);
              ctx.fillStyle = activeColor;
              ctx.beginPath();
              ctx.moveTo(rulerOffset - 6, yPx - 3);
              ctx.lineTo(rulerOffset - 6, yPx + 3);
              ctx.lineTo(rulerOffset - 1, yPx);
              ctx.closePath();
              ctx.fill();
            }
          }
        }

        ctx.restore();
      }
      ctx.restore();
    };

    const drawLogos = (ctx: CanvasRenderingContext2D) => {
      const hideOverlays = metadata?.blankKit ?? false;
      if (hideOverlays) return;

      const drawSingleLogo = (logo: LogoConfig | undefined, isTorso: boolean = false, placeholderLabel?: string) => {
        if (!logo || !logo.enabled) return;

        if (isTorso && logo.text && logo.text.trim()) {
          ctx.save();
          const xPx = logo.xPos * scale;
          const yPx = logo.yPos * scale;
          const wPx = logo.width * scale;
          const hPx = logo.height * scale;

          ctx.font = `bold ${hPx}px OldSport02AthleticNcv-E0gj, Impact, sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = '#ffffff';
          ctx.strokeStyle = '#000000';
          ctx.lineWidth = Math.max(1, Math.round(0.06 * hPx));

          ctx.strokeText(logo.text, xPx, yPx, wPx);
          ctx.fillText(logo.text, xPx, yPx, wPx);
          ctx.restore();
          return;
        }

        const wPx = logo.width * scale;
        const hPx = logo.height * scale;
        const xPx = logo.xPos * scale;
        const yPx = logo.yPos * scale;

        if (!logo.uploadedUrl) {
          if (placeholderLabel) {
            ctx.save();
            ctx.strokeStyle = 'rgba(228, 87, 46, 0.7)';
            ctx.lineWidth = 1;
            ctx.setLineDash([3, 3]);
            ctx.fillStyle = 'rgba(228, 87, 46, 0.08)';
            ctx.fillRect(xPx - wPx / 2, yPx - hPx / 2, wPx, hPx);
            ctx.strokeRect(xPx - wPx / 2, yPx - hPx / 2, wPx, hPx);
            ctx.fillStyle = '#E4572E';
            ctx.font = `600 ${Math.max(8, Math.round(0.08 * scale))}px system-ui, sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(placeholderLabel, xPx, yPx);
            ctx.restore();
          }
          return;
        }

        const cachedImg = logoImagesRef.current[logo.uploadedUrl];
        if (!cachedImg) {
          const img = new Image();
          img.onload = () => {
            logoImagesRef.current[logo.uploadedUrl!] = img;
            setPrefTrigger(prev => prev + 1);
          };
          img.src = logo.uploadedUrl;
          return;
        }

        ctx.save();
        ctx.drawImage(cachedImg, xPx - wPx / 2, yPx - hPx / 2, wPx, hPx);
        ctx.restore();
      };

      drawSingleLogo(panel.leftChestLogo, false);
      drawSingleLogo(panel.rightChestLogo, false);
      drawSingleLogo(panel.torsoLogo, true);
      drawSingleLogo(panel.bottomLeftLogo, false, 'LOGO LABEL TAG');
    };

    const drawPanelArtwork = () => {
      ctx.save();
      if (rulerOffset > 0) {
        ctx.translate(rulerOffset, rulerOffset);
      }

      // ── SPECIAL COLLAR PANEL RENDERING (18" x 4.5", Flat or Curved Arc with Stripes) ──
      if (panelKey === 'collar') {
        const collarConf = designConfig.collar || defaultDesignConfig.collar!;
        const collarPhysicalH = 4.5;
        const collarFile = collarConf.uploadedFileUrl || designConfig.trim?.collar?.uploadedUrl || null;
        const hasStripes = Boolean(collarConf.stripes && collarConf.stripes.length > 0);

        // If collar is empty/blank (default state or no uploaded file & style is blank), render transparency checkerboard like other panels
        const isCollarEmpty = collarConf.backgroundType === 'upload'
          ? (!collarFile && !hasStripes)
          : (!hasStripes && (!collarConf.generatedStyle || collarConf.generatedStyle === 'blank'));
        if (isCollarEmpty) {
          const checkSize = Math.max(12, Math.round(14 * (scale / 20)));
          for (let cy = 0; cy < height; cy += checkSize) {
            for (let cx = 0; cx < width; cx += checkSize) {
              const isEven = (Math.floor(cx / checkSize) + Math.floor(cy / checkSize)) % 2 === 0;
              ctx.fillStyle = isEven ? '#1e222d' : '#141720';
              ctx.fillRect(cx, cy, checkSize, checkSize);
            }
          }

          ctx.save();
          ctx.fillStyle = 'rgba(255, 255, 255, 0.25)';
          ctx.font = `600 ${Math.max(11, Math.round(12 * (scale / 20)))}px system-ui, sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(`— Empty (Triple-Click for Color) —`, width / 2, height / 2);
          ctx.restore();

          if (!is3DPreview) {
            ctx.save();
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
            ctx.lineWidth = 1;
            ctx.strokeRect(0, 0, width, height);

            // 0.5" Bleed Space Guide Line
            const bleedY = Math.round((0.5 / collarPhysicalH) * height);
            ctx.strokeStyle = 'rgba(234, 88, 12, 0.55)';
            ctx.lineWidth = 1;
            ctx.setLineDash([4, 4]);
            ctx.beginPath();
            ctx.moveTo(0, bleedY);
            ctx.lineTo(width, bleedY);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.restore();
          }

          drawLogos(ctx);
          drawTexts(ctx);
          drawTechnicalMarks(ctx);
          ctx.restore();
          return;
        }

        // 1. Determine background fill color or sample edge color from uploaded image
        let collarBgColor = collarConf.generatedColor1 || '#0A192F';

        if (collarConf.backgroundType === 'upload' && collarFile) {
          const cachedImg = logoImagesRef.current[collarFile];
          if (cachedImg && cachedImg.complete && cachedImg.naturalWidth > 0) {
            const sampled = sampleImageEdgeColor(cachedImg);
            if (sampled) {
              collarBgColor = sampled;
            }
          } else {
            const img = new Image();
            img.onload = () => {
              logoImagesRef.current[collarFile] = img;
              const sampled = sampleImageEdgeColor(img);
              if (sampled && (!collarConf.generatedColor1 || collarConf.generatedColor1 === '#0A192F' || collarConf.generatedColor1 === '#ffffff')) {
                updateActivePanel({ generatedColor1: sampled });
              }
              setPrefTrigger(prev => prev + 1);
            };
            img.src = collarFile;
          }
        }

        // 1. Clip artwork area so strokes and fills touch borders flush without bleeding outside
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, 0, width, height);
        ctx.clip();

        // 1a. Fill the WHOLE collar box with background colour (guarantees entire box is filled edge-to-edge!)
        ctx.fillStyle = collarBgColor;
        ctx.fillRect(-2, 0, width + 4, height);

        // If gradient fill is selected and not in upload mode, fill the whole box with the gradient
        if (collarConf.backgroundType !== 'upload') {
          const c1 = collarConf.generatedColor1 || '#0A192F';
          const c2 = collarConf.generatedColor2 || '#162A45';
          const style = collarConf.generatedStyle || 'solid';

          if (style === 'solid') {
            ctx.fillStyle = c1;
            ctx.fillRect(-2, 0, width + 4, height);
          } else if (style.includes('gradient')) {
            let grad: CanvasGradient;
            if (style === 'gradient-linear-lr') {
              grad = ctx.createLinearGradient(0, 0, width, 0);
            } else if (style === 'gradient-linear-tb') {
              grad = ctx.createLinearGradient(0, 0, 0, height);
            } else if (style === 'gradient-linear-diag') {
              grad = ctx.createLinearGradient(0, 0, width, height);
            } else {
              grad = ctx.createRadialGradient(width / 2, height / 2, 10, width / 2, height / 2, width * 0.6);
            }

            if (collarConf.gradientStops && collarConf.gradientStops.length >= 2) {
              const sortedStops = [...collarConf.gradientStops].sort((a, b) => a.offset - b.offset);
              sortedStops.forEach(s => {
                grad.addColorStop(Math.max(0, Math.min(1, s.offset / 100)), s.color);
              });
            } else {
              grad.addColorStop(0, c1);
              grad.addColorStop(1, c2);
            }
            ctx.fillStyle = grad;
            ctx.fillRect(-2, 0, width + 4, height);
          }
        } else if (collarConf.backgroundType === 'upload' && collarFile) {
          // Uploaded background graphic
          const cachedImg = logoImagesRef.current[collarFile];
          if (cachedImg && cachedImg.complete && cachedImg.naturalWidth > 0) {
            if (!collarConf.curved) {
              ctx.drawImage(cachedImg, 0, 0, width, height);
            } else {
              const archAmountInches = collarConf.curveAmount ?? 0.8;
              const archH = archAmountInches * (height / collarPhysicalH);
              ctx.save();
              ctx.imageSmoothingEnabled = true;
              ctx.imageSmoothingQuality = 'high';
              const sliceStep = 0.5;
              for (let x = 0; x < width; x += sliceStep) {
                const u = (x - width / 2) / (width / 2);
                const dy = archH * (u * u);
                const srcX = (x / width) * cachedImg.naturalWidth;
                const srcW = (sliceStep / width) * cachedImg.naturalWidth;
                ctx.drawImage(
                  cachedImg,
                  srcX, 0, srcW, cachedImg.naturalHeight,
                  x, dy, sliceStep + 0.2, height
                );
              }
              ctx.restore();
            }
          } else {
            const img = new Image();
            img.onload = () => {
              logoImagesRef.current[collarFile] = img;
              setPrefTrigger(prev => prev + 1);
            };
            img.src = collarFile;
          }
        }

        // 2. Horizontal Collar Stripes - Continuous Subpixel Vector Paths (Razor-Sharp, Zero Pixelation)
        if (collarConf.stripes && collarConf.stripes.length > 0) {
          const archAmountInches = collarConf.curveAmount ?? 0.8;
          const archH = archAmountInches * (height / collarPhysicalH);

          collarConf.stripes.forEach(st => {
            const stripeY = (st.yOffset / collarPhysicalH) * height;
            const stripeH = Math.max(1.5, (st.height / collarPhysicalH) * height);

            ctx.save();
            ctx.fillStyle = st.color;
            ctx.beginPath();

            if (collarConf.curved) {
              // Smooth quadratic curve evaluated with 0.5px subpixel steps
              const step = 0.5;
              const uLeft = (-2 - width / 2) / (width / 2);
              ctx.moveTo(-2, stripeY + archH * (uLeft * uLeft));

              // Trace top curve from left (-2) to right (width + 2)
              for (let x = -2; x <= width + 2; x += step) {
                const u = (x - width / 2) / (width / 2);
                ctx.lineTo(x, stripeY + archH * (u * u));
              }

              // Drop to bottom curve at right edge
              const uRight = (width + 2 - width / 2) / (width / 2);
              ctx.lineTo(width + 2, stripeY + stripeH + archH * (uRight * uRight));

              // Trace bottom curve from right (width + 2) back to left (-2)
              for (let x = width + 2; x >= -2; x -= step) {
                const u = (x - width / 2) / (width / 2);
                ctx.lineTo(x, stripeY + stripeH + archH * (u * u));
              }

              ctx.closePath();
              ctx.fill();
            } else {
              // Flat vector rectangle across full artboard
              ctx.fillRect(-2, stripeY, width + 4, stripeH);
            }
            ctx.restore();
          });
        }

        ctx.restore(); // Restore clip

        // 3. Border outline & 0.5" Bleed Space Guide Line
        if (!is3DPreview) {
          ctx.save();
          ctx.strokeStyle = collarConf.curved ? 'rgba(255, 255, 255, 0.35)' : '#1a1a1a';
          ctx.lineWidth = 1;
          if (collarConf.curved) {
            ctx.setLineDash([4, 4]);
            ctx.strokeRect(0, 0, width, height);
            ctx.setLineDash([]);
          } else {
            ctx.strokeRect(0, 0, width, height);
          }

          // 0.5" Bleed Space Guide Line (top margin for sewing / fold seam - clean line without text inside panel)
          const bleedY = Math.round((0.5 / collarPhysicalH) * height);
          ctx.strokeStyle = 'rgba(234, 88, 12, 0.55)';
          ctx.lineWidth = 1;
          ctx.setLineDash([4, 4]);
          ctx.beginPath();
          ctx.moveTo(0, bleedY);
          ctx.lineTo(width, bleedY);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.restore();
        }

        ctx.restore();
        return;
      }

      let bgUrl = panel.uploadedFileUrl;
      if (panelKey.startsWith('sleeve')) {
        bgUrl = previewSleeveType === 'full' 
          ? (panel.uploadedFileFullUrl || panel.uploadedFileUrl) 
          : (panel.uploadedFileHalfUrl || panel.uploadedFileUrl);
      }

      if (panel.backgroundType === 'upload') {
        if (bgUrl) {
          const cachedImg = logoImagesRef.current[bgUrl];
          if (cachedImg && cachedImg.complete) {
            ctx.fillStyle = panel.generatedColor1 || '#ffffff';
            ctx.fillRect(0, 0, width, height);

            const bgW = is3DPreview ? width : ((panel.bgWidth !== undefined ? panel.bgWidth : physicalW) * scale);
            const bgH = is3DPreview ? height : ((panel.bgHeight !== undefined ? panel.bgHeight : physicalH) * scale);
            const bgX = is3DPreview ? 0 : ((panel.bgX !== undefined ? panel.bgX : 0) * scale);
            const bgY = is3DPreview ? 0 : ((panel.bgY !== undefined ? panel.bgY : 0) * scale);

            ctx.save();
            ctx.globalAlpha = panel.bgOpacity !== undefined ? panel.bgOpacity : 1;
            ctx.translate(bgX + bgW / 2, bgY + bgH / 2);
            if (!is3DPreview && panel.bgRotation) {
              ctx.rotate((panel.bgRotation * Math.PI) / 180);
            } else if (is3DPreview && panel.bgRotation) {
              ctx.rotate((panel.bgRotation * Math.PI) / 180);
            }
            ctx.scale(panel.bgFlipX ? -1 : 1, panel.bgFlipY ? -1 : 1);
            ctx.drawImage(cachedImg, -bgW / 2, -bgH / 2, bgW, bgH);
            ctx.restore();

            if (!is3DPreview && editArtworkMode && panelKey === (activeTab === 'dual' ? dualActivePanel : activeTab)) {
              ctx.save();
              ctx.strokeStyle = '#E4572E';
              ctx.lineWidth = 1.75;
              ctx.setLineDash([6, 4]);
              ctx.strokeRect(bgX, bgY, bgW, bgH);
              ctx.setLineDash([]);
              const corners = [
                [bgX, bgY],
                [bgX + bgW, bgY],
                [bgX, bgY + bgH],
                [bgX + bgW, bgY + bgH]
              ];
              corners.forEach(([cx, cy]) => {
                ctx.fillStyle = '#FFFFFF';
                ctx.strokeStyle = '#E4572E';
                ctx.lineWidth = 1.5;
                ctx.fillRect(cx - 4, cy - 4, 8, 8);
                ctx.strokeRect(cx - 4, cy - 4, 8, 8);
              });
              ctx.restore();
            }

            drawLogos(ctx);
            drawTexts(ctx);
            drawTechnicalMarks(ctx);
          } else {
            const img = new Image();
            img.onload = () => {
              logoImagesRef.current[bgUrl] = img;
              setPrefTrigger(prev => prev + 1);
            };
            img.src = bgUrl;
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, width, height);
            drawLogos(ctx);
            drawTexts(ctx);
            drawTechnicalMarks(ctx);
          }
        } else {
          if (is3DPreview) {
            ctx.fillStyle = designConfig.front?.generatedColor1 || '#ffffff';
            ctx.fillRect(0, 0, width, height);
            drawLogos(ctx);
            drawTexts(ctx);
            drawTechnicalMarks(ctx);
            ctx.restore();
            return;
          }
          // Standard Photoshop / CorelDraw Transparency Checks Print for Empty Panels
          const checkSize = Math.max(12, Math.round(14 * (scale / 20)));
          for (let cy = 0; cy < height; cy += checkSize) {
            for (let cx = 0; cx < width; cx += checkSize) {
              const isEven = (Math.floor(cx / checkSize) + Math.floor(cy / checkSize)) % 2 === 0;
              ctx.fillStyle = isEven ? '#1e222d' : '#141720';
              ctx.fillRect(cx, cy, checkSize, checkSize);
            }
          }

          // Subtle watermark in the center indicating empty panel
          ctx.save();
          ctx.fillStyle = 'rgba(255, 255, 255, 0.25)';
          ctx.font = `600 ${Math.max(11, Math.round(12 * (scale / 20)))}px system-ui, sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(`— Empty (Triple-Click for Color) —`, width / 2, height / 2);
          ctx.restore();

          if (!is3DPreview) {
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
            ctx.lineWidth = 1;
            ctx.strokeRect(0, 0, width, height);
          }

          drawLogos(ctx);
          drawTexts(ctx);
          drawTechnicalMarks(ctx);
        }
      } else {
        const c1 = panel.generatedColor1 || '#ffffff';
        const c2 = panel.generatedColor2 || '#1D4ED8';
        const style = panel.generatedStyle || 'solid';
        
        if (style === 'solid') {
          ctx.fillStyle = c1;
          ctx.fillRect(0, 0, width, height);
        } else if (style === 'gradient-linear-tb' || style === 'gradient-linear-lr' || style === 'gradient-linear-diag' || style === 'gradient-radial' || style === 'neon-gradient') {
          let gradient: CanvasGradient;
          if (style === 'gradient-linear-tb') {
            gradient = ctx.createLinearGradient(0, 0, 0, height);
          } else if (style === 'gradient-linear-lr') {
            gradient = ctx.createLinearGradient(0, 0, width, 0);
          } else if (style === 'gradient-linear-diag') {
            gradient = ctx.createLinearGradient(0, 0, width, height);
          } else {
            gradient = ctx.createRadialGradient(width / 2, height / 2, 20, width / 2, height / 2, Math.max(width, height) * 0.7);
          }

          if (panel.gradientStops && panel.gradientStops.length >= 2) {
            const sortedStops = [...panel.gradientStops].sort((a, b) => a.offset - b.offset);
            sortedStops.forEach(s => {
              const clamped = Math.max(0, Math.min(1, s.offset / 100));
              gradient.addColorStop(clamped, s.color);
            });
          } else {
            gradient.addColorStop(0, c1);
            gradient.addColorStop(1, c2);
          }
          ctx.fillStyle = gradient;
          ctx.fillRect(0, 0, width, height);
        } else if (style === 'classic-stripes') {
          ctx.fillStyle = c2;
          ctx.fillRect(0, 0, width, height);
          
          ctx.fillStyle = c1;
          ctx.beginPath();
          for (let i = -100; i < width + height; i += 60) {
            ctx.moveTo(i, 0);
            ctx.lineTo(i + 30, 0);
            ctx.lineTo(i - 100 + 30, height);
            ctx.lineTo(i - 100, height);
          }
          ctx.fill();
        } else if (style === 'camo-glow') {
          ctx.fillStyle = '#111';
          ctx.fillRect(0, 0, width, height);
          
          ctx.fillStyle = c1;
          ctx.beginPath();
          ctx.arc(width * 0.3, height * 0.25, 80, 0, Math.PI * 2);
          ctx.arc(width * 0.7, height * 0.75, 120, 0, Math.PI * 2);
          ctx.fill();
          
          ctx.fillStyle = c2;
          ctx.beginPath();
          ctx.arc(width * 0.8, height * 0.25, 60, 0, Math.PI * 2);
          ctx.arc(width * 0.2, height * 0.8, 90, 0, Math.PI * 2);
          ctx.fill();
        } else {
          // Default panel base color: Pure White inside, like Illustrator artboard
          ctx.fillStyle = c1 || '#ffffff';
          ctx.fillRect(0, 0, width, height);
        }
        
        drawLogos(ctx);
        drawTexts(ctx);
        drawTechnicalMarks(ctx);
      }

      // ── SLEEVE STRIPE AT BOTTOM (Height: 2.0 inches fixed, Width: fits sleeve panel) ──
      // In 2D export / editor, draw the stripe on the 2D sleeve pattern; in 3D preview, the stripe is mapped to the actual 3D sleeve cuff pieces
      if (!is3DPreview && (panelKey === 'sleeveLeft' || panelKey === 'sleeveRight')) {
        const stripeConf = designConfig.trim?.sleeveStripe;
        if (stripeConf && stripeConf.enabled === true && (stripeConf.color || stripeConf.uploadedUrl || stripeConf.gradientStops)) {
          const stripeHInches = stripeConf.height || 2.0;
          const stripeHPx = Math.round(stripeHInches * scale);
          const stripeYPx = height - stripeHPx;
          const stripeWPx = width;

          if (stripeConf.uploadedUrl) {
            const cachedStripeImg = logoImagesRef.current[stripeConf.uploadedUrl];
            if (cachedStripeImg && cachedStripeImg.complete) {
              ctx.drawImage(cachedStripeImg, 0, stripeYPx, stripeWPx, stripeHPx);
            } else {
              const img = new Image();
              img.onload = () => {
                logoImagesRef.current[stripeConf.uploadedUrl!] = img;
                setPrefTrigger(prev => prev + 1);
              };
              img.src = stripeConf.uploadedUrl;
              ctx.fillStyle = stripeConf.color || '#171717';
              ctx.fillRect(0, stripeYPx, stripeWPx, stripeHPx);
            }
          } else if (stripeConf.fillType === 'gradient' || (stripeConf.gradientStops && stripeConf.gradientStops.length >= 2)) {
            let grad: CanvasGradient;
            const style = stripeConf.gradientStyle || 'gradient-linear-lr';
            if (style === 'gradient-linear-lr') {
              grad = ctx.createLinearGradient(0, stripeYPx, stripeWPx, stripeYPx);
            } else if (style === 'gradient-linear-tb') {
              grad = ctx.createLinearGradient(0, stripeYPx, 0, stripeYPx + stripeHPx);
            } else if (style === 'gradient-linear-diag') {
              grad = ctx.createLinearGradient(0, stripeYPx, stripeWPx, stripeYPx + stripeHPx);
            } else {
              grad = ctx.createRadialGradient(stripeWPx / 2, stripeYPx + stripeHPx / 2, 5, stripeWPx / 2, stripeYPx + stripeHPx / 2, Math.max(stripeWPx, stripeHPx) * 0.6);
            }

            const stops = stripeConf.gradientStops && stripeConf.gradientStops.length >= 2
              ? [...stripeConf.gradientStops].sort((a, b) => a.offset - b.offset)
              : [
                  { color: stripeConf.color || '#171717', offset: 0 },
                  { color: '#ffffff', offset: 100 }
                ];

            stops.forEach(s => {
              const clamped = Math.max(0, Math.min(1, s.offset / 100));
              grad.addColorStop(clamped, s.color);
            });
            ctx.fillStyle = grad;
            ctx.fillRect(0, stripeYPx, stripeWPx, stripeHPx);
          } else if (stripeConf.color) {
            ctx.fillStyle = stripeConf.color;
            ctx.fillRect(0, stripeYPx, stripeWPx, stripeHPx);
          }

          // Subtle guide mark on 2D canvas showing 2.0" stripe boundary
          if (!is3DPreview) {
            ctx.save();
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
            ctx.lineWidth = 1;
            ctx.setLineDash([4, 4]);
            ctx.beginPath();
            ctx.moveTo(0, stripeYPx);
            ctx.lineTo(stripeWPx, stripeYPx);
            ctx.stroke();
            ctx.setLineDash([]);
            
            ctx.fillStyle = 'rgba(255, 255, 255, 0.7)';
            ctx.font = 'bold 9px system-ui, sans-serif';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'bottom';
            ctx.fillText('2.0" Sleeve Stripe', 6, stripeYPx - 2);
            ctx.restore();
          }
        }
      }

      // ── PANEL OUTLINE BORDER (Default ON: 2px Black Stroke on Front, Back & Sleeves) ──
      const isOutlinePanel = panelKey === 'front' || panelKey === 'back' || panelKey === 'sleeveLeft' || panelKey === 'sleeveRight';
      if (!is3DPreview && isOutlinePanel) {
        const outlineCfg = designConfig.panelOutline || { enabled: true, color: '#000000', widthPx: 2 };
        if (outlineCfg.enabled ?? true) {
          const lw = Math.max(0.5, Number(outlineCfg.widthPx ?? 2));
          ctx.save();
          ctx.strokeStyle = outlineCfg.color || '#000000';
          ctx.lineWidth = lw;
          ctx.strokeRect(lw / 2, lw / 2, width - lw, height - lw);
          ctx.restore();
        } else {
          // Subtle hairline canvas artboard edge when Panel Outline is turned OFF
          ctx.save();
          ctx.strokeStyle = 'rgba(0, 0, 0, 0.12)';
          ctx.lineWidth = 1;
          ctx.strokeRect(0.5, 0.5, width - 1, height - 1);
          ctx.restore();
        }
      }

      ctx.restore();
    };

    drawPanelArtwork();
    drawRulersAndGrid(ctx);
  };
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const activeEl = document.activeElement;
      const isInputActive = !!(
        activeEl && (
          activeEl.tagName === 'INPUT' ||
          activeEl.tagName === 'TEXTAREA' ||
          (activeEl as HTMLElement).isContentEditable
        )
      );

      const isCtrl = e.ctrlKey || e.metaKey;
      const key = e.key.toUpperCase();

      // 1. HARD BROWSER RELOAD PROTECTION & RULER SHORTCUT: Ctrl+R (Cmd+R), Shift+R, or R
      if ((isCtrl && key === 'R') || (e.shiftKey && key === 'R')) {
        e.preventDefault();
        e.stopPropagation();
        setRulersEnabled(prev => {
          const next = !prev;
          localStorage.setItem('fivenest_pref_rulers', JSON.stringify(next));
          toast.success(next ? 'Rulers Shown (Ctrl+R)' : 'Rulers Hidden (Ctrl+R)');
          return next;
        });
        return;
      }

      // 2. GUIDELINES SHORTCUT: Ctrl+G, Shift+G, Ctrl+., or G (when not typing in an input)
      if ((isCtrl && (key === 'G' || e.key === '.')) || (e.shiftKey && key === 'G') || (!isCtrl && !isInputActive && key === 'G')) {
        e.preventDefault();
        e.stopPropagation();
        setShowGuidelines(prev => {
          const next = !prev;
          toast.success(next ? 'Guidelines Shown (Ctrl+G)' : 'Guidelines Hidden (Ctrl+G)');
          return next;
        });
        return;
      }

      // 2b. LOCK / UNLOCK GUIDELINES SHORTCUT: Ctrl+; or Ctrl+Alt+; or Alt+L
      if ((isCtrl && (e.key === ';' || e.key === ':')) || (e.altKey && key === 'L')) {
        e.preventDefault();
        e.stopPropagation();
        handleToggleLockGuidelines();
        return;
      }

      // 3. UNDO: Ctrl+Z / Cmd+Z (only if not typing in an input)
      if (isCtrl && key === 'Z' && !e.shiftKey) {
        if (!isInputActive) {
          e.preventDefault();
          e.stopPropagation();
          handleUndoRef.current();
          return;
        }
      }

      // 4. REDO: Ctrl+Shift+Z, Cmd+Shift+Z, or Ctrl+Y
      if ((isCtrl && key === 'Z' && e.shiftKey) || (isCtrl && key === 'Y')) {
        if (!isInputActive) {
          e.preventDefault();
          e.stopPropagation();
          handleRedoRef.current();
          return;
        }
      }

      // If user is actively typing in an input or textarea, let normal text entry happen for other keys
      if (isInputActive) {
        return;
      }

      // 4b. SWAP FILL & STROKE: Shift+X (Illustrator standard)
      if (e.shiftKey && key === 'X' && !isCtrl && !e.altKey) {
        e.preventDefault();
        e.stopPropagation();
        handleSwapFillStrokeRef.current();
        return;
      }

      // 4c. DEFAULT FILL & STROKE: D (Illustrator standard)
      if (key === 'D' && !isCtrl && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        e.stopPropagation();
        handleDefaultFillStrokeRef.current();
        return;
      }

      // 5. BULK ZIP IMPORT: Ctrl+Shift+I, Cmd+Shift+I, Ctrl+Shift+U, Cmd+Shift+U, Ctrl+B, Cmd+B
      if (
        (isCtrl && e.shiftKey && (key === 'I' || key === 'U')) ||
        (isCtrl && !e.shiftKey && key === 'B')
      ) {
        e.preventDefault();
        e.stopPropagation();
        zipInputRef.current?.click();
        return;
      }

      // 6. IMPORT / UPLOAD SINGLE GRAPHIC: Ctrl+I, Cmd+I, Ctrl+U, Cmd+U, Ctrl+O, Cmd+O
      if (isCtrl && (key === 'I' || key === 'U' || key === 'O')) {
        e.preventDefault();
        e.stopPropagation();
        fileInputRef.current?.click();
        return;
      }

      // 7. ZOOM RESET / FIT: Ctrl + 0
      if (isCtrl && key === '0') {
        e.preventDefault();
        handleFitToScreen();
        return;
      }

      // 8. ZOOM IN: Ctrl + '=' or Ctrl + '+'
      if (isCtrl && (e.key === '=' || e.key === '+')) {
        e.preventDefault();
        handleZoomChange(zoom + 0.25);
        return;
      }

      // 9. ZOOM OUT: Ctrl + '-'
      if (isCtrl && e.key === '-') {
        e.preventDefault();
        handleZoomChange(zoom - 0.25);
        return;
      }

      // 10. SPACEBAR PAN
      if (e.key === ' ') {
        e.preventDefault();
        setSpaceKeyPressed(true);
        return;
      }

      if (e.key === 'Alt') {
        setAltKeyPressed(true);
      }

      // 11. TOOL SHORTCUTS (without Ctrl)
      if (!isCtrl) {
        if (key === 'V' || e.key === 'F1') {
          setActiveTool('pick');
          if (e.key === 'F1') {
            e.preventDefault();
            setShowShortcutsModal(true);
          }
          return;
        }
        if (key === 'H') {
          setActiveTool('pan');
          return;
        }
        if (key === 'Z') {
          setActiveTool('zoom');
          setZKeyPressed(true);
          return;
        }
        if (key === 'T') {
          setActiveTool('text');
          return;
        }
        if (key === 'L') {
          setActiveTool('logo');
          return;
        }
        if (key === 'U') {
          fileInputRef.current?.click();
          return;
        }
        if (key === 'I') {
          setActiveTool('eyedrop');
          return;
        }
        if (e.key === 'Escape') {
          if (activeTextLayer) {
            setActiveTextLayer(null);
            setPrefTrigger(prev => prev + 1);
            return;
          }
        }
        if (e.key === 'Delete' || e.key === 'Backspace') {
          e.preventDefault();
          e.stopPropagation();

          // Case 1: Name or Number (or SizeTag) is selected -> HIDE that layer, do NOT delete background
          if (activeTextLayer === 'name') {
            updateTextConfig('name', { enabled: false });
            setActiveTextLayer(null);
            setPrefTrigger(prev => prev + 1);
            toast.info('Player Name hidden (use Show: Name or Layer checkbox to restore)');
            return;
          }
          if (activeTextLayer === 'number') {
            updateTextConfig('number', { enabled: false });
            setActiveTextLayer(null);
            setPrefTrigger(prev => prev + 1);
            toast.info('Player Number hidden (use Show: Number or Layer checkbox to restore)');
            return;
          }
          if (activeTextLayer === 'sizeTag') {
            updateTextConfig('sizeTag', { enabled: false });
            setActiveTextLayer(null);
            setPrefTrigger(prev => prev + 1);
            toast.info('Size Tag hidden');
            return;
          }

          // Case 2: Panel is selected, but Name & Number is NOT selected -> Delete background
          const targetTab = activeTab === 'threeD' ? 'front' : activeTab === 'dual' ? dualActivePanel : activeTab;
          if (targetTab.startsWith('sleeve')) {
            updateActivePanel({
              uploadedFileUrl: null,
              uploadedFileHalfUrl: null,
              uploadedFileFullUrl: null
            });
          } else {
            updateActivePanel({ uploadedFileUrl: null });
          }
          setPrefTrigger(prev => prev + 1);
          toast.info('Panel background removed');
          return;
        }
      }

      // 12. TEXT MANIPULATION & ALIGNMENT (Arrow keys, C, E, P, T, B, L, R)
      const targetLayer: 'name' | 'number' = activeTextLayer || (activePanel.nameConfig?.enabled ? 'name' : 'number');
      const conf = activePanel[targetLayer === 'name' ? 'nameConfig' : 'numberConfig'];

      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
        if (!conf) return;
        e.preventDefault();
        // Precision Nudge:
        // - Shift + Arrow: ultra-fine micro precision (0.05% / ~0.3px)
        // - Normal Arrow: slow, precise pixel-level nudge (0.2% / ~1.2px)
        // - Ctrl / Cmd + Arrow: faster macro nudge (1.0% / ~6px)
        const step = e.shiftKey ? 0.05 : (e.ctrlKey || e.metaKey) ? 1.0 : 0.2;

        const currentX = conf.xPos !== undefined ? conf.xPos : 50;
        const currentY = conf.yPos;

        let newX = currentX;
        let newY = currentY;

        if (e.key === 'ArrowUp') {
          newY = Math.max(0, Number((currentY - step).toFixed(2)));
        } else if (e.key === 'ArrowDown') {
          newY = Math.min(100, Number((currentY + step).toFixed(2)));
        } else if (e.key === 'ArrowLeft') {
          newX = Math.max(0, Number((currentX - step).toFixed(2)));
        } else if (e.key === 'ArrowRight') {
          newX = Math.min(100, Number((currentX + step).toFixed(2)));
        }

        const targetTab = (activeTab === 'threeD' ? 'front' : activeTab === 'dual' ? dualActivePanel : activeTab) as 'front' | 'back' | 'sleeveLeft' | 'sleeveRight' | 'a4Print';
        undoableConfigChange({
          ...designConfig,
          [targetTab]: {
            ...activePanel,
            [targetLayer === 'name' ? 'nameConfig' : 'numberConfig']: {
              ...conf,
              xPos: newX,
              yPos: newY
            }
          }
        });
        return;
      }

      if (['C', 'E', 'P', 'T', 'B', 'L', 'R'].includes(key) && !isCtrl) {
        const targetTab = (activeTab === 'threeD' ? 'front' : activeTab === 'dual' ? dualActivePanel : activeTab) as 'front' | 'back' | 'sleeveLeft' | 'sleeveRight' | 'a4Print';
        let updatedTextConfig = { ...conf };
        if (key === 'C') {
          updatedTextConfig.align = 'center';
          updatedTextConfig.xPos = 50;
        } else if (key === 'E') {
          updatedTextConfig.yPos = 50;
        } else if (key === 'P') {
          updatedTextConfig.align = 'center';
          updatedTextConfig.yPos = 50;
          updatedTextConfig.xPos = 50;
        } else if (key === 'T') {
          updatedTextConfig.yPos = 5;
        } else if (key === 'B') {
          updatedTextConfig.yPos = 92;
        } else if (key === 'L') {
          updatedTextConfig.align = 'left';
          delete (updatedTextConfig as any).xPos;
        } else if (key === 'R') {
          if (activeTextLayer) {
            updatedTextConfig.align = 'right';
            delete (updatedTextConfig as any).xPos;
          } else {
            setRulersEnabled(prev => {
              const next = !prev;
              localStorage.setItem('fivenest_pref_rulers', JSON.stringify(next));
              toast.success(next ? 'Rulers Shown (R)' : 'Rulers Hidden (R)');
              return next;
            });
            return;
          }
        }

        undoableConfigChange({
          ...designConfig,
          [targetTab]: {
            ...activePanel,
            [targetLayer === 'name' ? 'nameConfig' : 'numberConfig']: updatedTextConfig
          }
        });
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.key === ' ') {
        setSpaceKeyPressed(false);
        panStartRef.current = null;
      }
      if (e.key === 'Alt') {
        setAltKeyPressed(false);
      }
      if (e.key.toLowerCase() === 'z') {
        setZKeyPressed(false);
        setDragStart(null);
      }
    };

    window.addEventListener('keydown', handleKeyDown, { capture: true });
    window.addEventListener('keyup', handleKeyUp, { capture: true });
    window.addEventListener('mouseup', handleCanvasMouseUp);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, { capture: true });
      window.removeEventListener('keyup', handleKeyUp, { capture: true });
      window.removeEventListener('mouseup', handleCanvasMouseUp);
    };
  }, [activePanel, activeTextLayer, activeTab, dualActivePanel, designConfig]);

  // Draw preview canvas (Single or Dual Front & Back)
  useEffect(() => {
    if (activeTab === 'threeD') return;

    const rulerOffset = rulersEnabled ? Math.round(0.55 * scale) : 0;

    if (activeTab === 'dual') {
      // 0. Collar Panel (18" x 4.5" at top)
      if (collarCanvasRef.current) {
        const cCtx = collarCanvasRef.current.getContext('2d');
        if (cCtx) {
          collarCanvasRef.current.width = Math.round((collarSpreadWidth + rulerOffset) * zoom);
          collarCanvasRef.current.height = Math.round((collarSpreadHeight + rulerOffset) * zoom);
          cCtx.scale(zoom, zoom);
          renderPanelToCanvas('collar', cCtx, collarSpreadWidth, collarSpreadHeight, scale, false);
        }
      }
      // 1. Left Sleeve
      if (leftSleeveCanvasRef.current) {
        const lsCtx = leftSleeveCanvasRef.current.getContext('2d');
        if (lsCtx) {
          leftSleeveCanvasRef.current.width = (sleeveSpreadWidth + rulerOffset) * zoom;
          leftSleeveCanvasRef.current.height = (sleeveSpreadHeight + rulerOffset) * zoom;
          lsCtx.scale(zoom, zoom);
          renderPanelToCanvas('sleeveLeft', lsCtx, sleeveSpreadWidth, sleeveSpreadHeight, scale, false);
        }
      }
      // 2. Front Panel
      if (frontCanvasRef.current) {
        const fCtx = frontCanvasRef.current.getContext('2d');
        if (fCtx) {
          frontCanvasRef.current.width = (width + rulerOffset) * zoom;
          frontCanvasRef.current.height = (height + rulerOffset) * zoom;
          fCtx.scale(zoom, zoom);
          renderPanelToCanvas('front', fCtx, width, height, scale, false);
        }
      }
      // 3. Back Panel
      if (backCanvasRef.current) {
        const bCtx = backCanvasRef.current.getContext('2d');
        if (bCtx) {
          backCanvasRef.current.width = (width + rulerOffset) * zoom;
          backCanvasRef.current.height = (height + rulerOffset) * zoom;
          bCtx.scale(zoom, zoom);
          renderPanelToCanvas('back', bCtx, width, height, scale, false);
        }
      }
      // 4. Right Sleeve
      if (rightSleeveCanvasRef.current) {
        const rsCtx = rightSleeveCanvasRef.current.getContext('2d');
        if (rsCtx) {
          rightSleeveCanvasRef.current.width = (sleeveSpreadWidth + rulerOffset) * zoom;
          rightSleeveCanvasRef.current.height = (sleeveSpreadHeight + rulerOffset) * zoom;
          rsCtx.scale(zoom, zoom);
          renderPanelToCanvas('sleeveRight', rsCtx, sleeveSpreadWidth, sleeveSpreadHeight, scale, false);
        }
      }
      // 5. A4 Size Back Print Panel (10" x 11")
      if (a4CanvasRef.current) {
        const a4Ctx = a4CanvasRef.current.getContext('2d');
        if (a4Ctx) {
          a4CanvasRef.current.width = Math.round((a4SpreadWidth + rulerOffset) * zoom);
          a4CanvasRef.current.height = Math.round((a4SpreadHeight + rulerOffset) * zoom);
          a4Ctx.scale(zoom, zoom);
          renderPanelToCanvas('a4Print', a4Ctx, a4SpreadWidth, a4SpreadHeight, scale, false);
        }
      }
      return;
    }

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const currentRulerOffset = rulerOffset;
    canvas.width = Math.round((width + currentRulerOffset) * zoom);
    canvas.height = Math.round((height + currentRulerOffset) * zoom);
    ctx.scale(zoom, zoom);

    renderPanelToCanvas(activeTab, ctx, width, height, scale, false);
  }, [activeTab, dualActivePanel, activePanel, previewName, previewNumber, designConfig, customFonts, metadata, previewSleeveType, prefTrigger, zoom, showGuidelines, lockGuidelines, rulersEnabled, rulerUnit, draggingGuide, editArtworkMode]);

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onload = (uploadEvent) => {
        const url = uploadEvent.target?.result as string;
        const targetUpload = activeTab === 'dual' ? dualActivePanel : activeTab;
        if (targetUpload.startsWith('sleeve')) {
          if (previewSleeveType === 'full') {
            updateActivePanel({
              backgroundType: 'upload',
              uploadedFileFullUrl: url
            });
          } else {
            updateActivePanel({
              backgroundType: 'upload',
              uploadedFileHalfUrl: url
            });
          }
        } else if (targetUpload === 'a4Print') {
          const img = new Image();
          img.onload = () => {
            logoImagesRef.current[url] = img;
            let targetW = parseFloat((img.naturalWidth / 300).toFixed(2));
            let targetH = parseFloat((img.naturalHeight / 300).toFixed(2));
            if (targetW > 10 || targetH > 11) {
              const fitRatio = Math.min(10 / targetW, 11 / targetH);
              targetW = parseFloat((targetW * fitRatio).toFixed(2));
              targetH = parseFloat((targetH * fitRatio).toFixed(2));
            }
            const centerX = parseFloat(Math.max(0, (10 - targetW) / 2).toFixed(2));
            const centerY = parseFloat(Math.max(0, (11 - targetH) / 2).toFixed(2));
            updateActivePanel({
              backgroundType: 'upload',
              uploadedFileUrl: url,
              bgWidth: targetW,
              bgHeight: targetH,
              bgX: centerX,
              bgY: centerY,
              bgLockAspectRatio: true
            });
          };
          img.src = url;
        } else if (targetUpload === 'collar') {
          const img = new Image();
          img.onload = () => {
            logoImagesRef.current[url] = img;
            const edgeColor = sampleImageEdgeColor(img);
            const currentCollar = designConfig.collar || defaultDesignConfig.collar!;
            const currentTrim = designConfig.trim || {
              collar: { color: edgeColor || designConfig.front.generatedColor1, uploadedUrl: null },
              placket: { color: designConfig.front.generatedColor1, uploadedUrl: null },
              sleeveStripe: { enabled: false, color: designConfig.front.generatedColor1, uploadedUrl: null, height: 2.0, fillType: 'solid' }
            };
            const updated = {
              ...designConfig,
              collar: {
                ...currentCollar,
                backgroundType: 'upload' as const,
                uploadedFileUrl: url,
                generatedStyle: 'solid',
                generatedColor1: edgeColor || currentCollar.generatedColor1
              },
              trim: {
                ...currentTrim,
                collar: {
                  ...currentTrim.collar,
                  uploadedUrl: url,
                  color: edgeColor || currentTrim.collar?.color || designConfig.front.generatedColor1
                }
              }
            };
            onDesignConfigChange(updated);
            setPrefTrigger(prev => prev + 1);
          };
          img.src = url;
        } else {
          const defW = targetUpload === 'front' ? (designConfig.front?.customWidth || 22) : targetUpload === 'back' ? (designConfig.back?.customWidth || 22) : physicalWidth;
          const defH = targetUpload === 'front' ? (designConfig.front?.customHeight || 30) : targetUpload === 'back' ? (designConfig.back?.customHeight || 30) : physicalHeight;
          const img = new Image();
          img.onload = () => {
            logoImagesRef.current[url] = img;
            updateActivePanel({
              backgroundType: 'upload',
              uploadedFileUrl: url,
              bgWidth: defW,
              bgHeight: defH,
              bgX: 0,
              bgY: 0,
              bgLockAspectRatio: true,
              bgRotation: 0,
              bgFlipX: false,
              bgFlipY: false,
              bgOpacity: 1
            });
          };
          img.src = url;
        }
      };
      reader.readAsDataURL(file);
    }
    e.target.value = '';
  };


  const handleLogoFileUpload = (position: 'leftChest' | 'rightChest' | 'torso' | 'bottomLeft', e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const url = ev.target?.result as string;
      const logoKey = position === 'leftChest' ? 'leftChestLogo' 
        : position === 'rightChest' ? 'rightChestLogo' 
        : position === 'torso' ? 'torsoLogo'
        : 'bottomLeftLogo';
      updateActivePanel({ [logoKey]: { ...((activePanel as any)[logoKey] || {}), uploadedUrl: url, enabled: true } });
      setPrefTrigger((prev: number) => prev + 1);
    };
    reader.readAsDataURL(file);
  };

  // Helper: Levenshtein distance for fuzzy matching filename typos
  const levenshteinDistance = (s1: string, s2: string): number => {
    const m = s1.length;
    const n = s2.length;
    if (m === 0) return n;
    if (n === 0) return m;
    const d: number[][] = [];
    for (let i = 0; i <= m; i++) d[i] = [i];
    for (let j = 0; j <= n; j++) d[0][j] = j;
    for (let i = 1; i <= m; i++) {
      for (let j = 1; j <= n; j++) {
        const cost = s1[i - 1] === s2[j - 1] ? 0 : 1;
        d[i][j] = Math.min(
          d[i - 1][j] + 1,
          d[i][j - 1] + 1,
          d[i - 1][j - 1] + cost
        );
      }
    }
    return d[m][n];
  };

  // Smart Panel Classifier for ZIP Importer (tolerant of typos and naming variations)
  type ZipPanelTarget =
    | 'front'
    | 'front_no_logo'
    | 'back'
    | 'collar'
    | 'sleeveLeft_half'
    | 'sleeveLeft_full'
    | 'sleeveLeft_both'
    | 'sleeveRight_half'
    | 'sleeveRight_full'
    | 'sleeveRight_both'
    | 'sleeve_both_half'
    | 'sleeve_both_full'
    | 'sleeve_both_all'
    | null;

  const classifyZipPanelFile = (rawPath: string): ZipPanelTarget => {
    const pathParts = rawPath.split('/');
    const baseFilename = pathParts[pathParts.length - 1];
    const nameWithoutExt = baseFilename.replace(/\.[a-zA-Z0-9]+$/, '').toLowerCase();
    const folder = pathParts.length > 1 ? pathParts[pathParts.length - 2].toLowerCase() : '';

    const cleanName = nameWithoutExt.replace(/[^a-z0-9]/g, ' ');
    const cleanFolder = folder.replace(/[^a-z0-9]/g, ' ');
    const combined = `${cleanFolder} ${cleanName}`.trim();
    const words = combined.split(/\s+/).filter(Boolean);

    const containsSub = (sub: string) => combined.includes(sub);

    const hasFuzzyWord = (target: string, maxDist: number = 1): boolean => {
      return words.some(w => {
        if (w === target) return true;
        if (w.length >= 3 && Math.abs(w.length - target.length) <= maxDist) {
          return levenshteinDistance(w, target) <= maxDist;
        }
        return false;
      });
    };

    // 1. COLLAR PANEL (Handles: collar, colar, coler, coller, collor, cllr, neck, neckband, rib, ribbing)
    const collarKeywords = [
      'collar', 'collars', 'colar', 'coler', 'coller', 'collor', 'cllr', 
      'kollar', 'kolar', 'neck', 'neckband', 'neckrib', 'rib', 'ribbing',
      'collarband', 'collarstrip', 'collartrim', 'ribcollar'
    ];
    const isCollar = 
      words.some(w => collarKeywords.includes(w)) ||
      hasFuzzyWord('collar', 2) ||
      hasFuzzyWord('neckband', 2) ||
      containsSub('collar') ||
      containsSub('colar') ||
      containsSub('coler') ||
      containsSub('coller') ||
      containsSub('collor') ||
      containsSub('neck') ||
      containsSub('ribbing');

    if (isCollar) {
      return 'collar';
    }

    // 2. SLEEVE PANELS (Handles: sleeve, sleev, sleve, slevee, slv, arm, shoulder, lhs, rhs)
    const sleeveKeywords = ['sleeve', 'sleev', 'sleve', 'slevee', 'slev', 'slv', 'sl', 'sleeves', 'arm', 'shoulder', 'cuff', 'hand'];
    const hasSleeveWord = 
      words.some(w => sleeveKeywords.includes(w)) || 
      hasFuzzyWord('sleeve', 2) || 
      containsSub('sleeve') || 
      containsSub('sleev') || 
      containsSub('sleve') || 
      containsSub('slv');

    const hasLeftWord = 
      words.some(w => ['left', 'lft', 'lef', 'letf', 'lefft', 'lhs', 'lfs', 'ls'].includes(w)) ||
      hasFuzzyWord('left', 1) ||
      containsSub('left') ||
      words.includes('l');

    const hasRightWord = 
      words.some(w => ['right', 'rgt', 'rit', 'rigth', 'rigt', 'rihgt', 'rght', 'rite', 'rhs', 'rfs', 'rs'].includes(w)) ||
      hasFuzzyWord('right', 1) ||
      containsSub('right') ||
      words.includes('r');

    const isLeftSleeve = hasLeftWord && (hasSleeveWord || words.some(w => ['lhs', 'lfs', 'ls'].includes(w)) || containsSub('left sleeve') || containsSub('l sleeve') || containsSub('sleeve l') || containsSub('lsleeve'));
    const isRightSleeve = hasRightWord && (hasSleeveWord || words.some(w => ['rhs', 'rfs', 'rs'].includes(w)) || containsSub('right sleeve') || containsSub('r sleeve') || containsSub('sleeve r') || containsSub('rsleeve'));

    const isFullSleeve = 
      words.some(w => ['full', 'ful', 'long', 'lng', 'fls', 'lfs', 'rfs'].includes(w)) ||
      hasFuzzyWord('full', 1) ||
      containsSub('full') ||
      containsSub('long');

    const isHalfSleeve = 
      words.some(w => ['half', 'haf', 'hlf', 'short', 'shrt', 'hs', 'lhs', 'rhs'].includes(w)) ||
      hasFuzzyWord('half', 1) ||
      containsSub('half') ||
      containsSub('short');

    if (isLeftSleeve && !isRightSleeve) {
      if (isFullSleeve && !isHalfSleeve) return 'sleeveLeft_full';
      if (isHalfSleeve && !isFullSleeve) return 'sleeveLeft_half';
      return 'sleeveLeft_both';
    }

    if (isRightSleeve && !isLeftSleeve) {
      if (isFullSleeve && !isHalfSleeve) return 'sleeveRight_full';
      if (isHalfSleeve && !isFullSleeve) return 'sleeveRight_half';
      return 'sleeveRight_both';
    }

    if (hasSleeveWord) {
      if (isFullSleeve && !isHalfSleeve) return 'sleeve_both_full';
      if (isHalfSleeve && !isFullSleeve) return 'sleeve_both_half';
      return 'sleeve_both_all';
    }

    // 3. FRONT PANEL (Handles: front, frnt, fornt, font, frt, fron, chest, torso, 01)
    const frontKeywords = [
      'front', 'frnt', 'fornt', 'font', 'frt', 'fron', 'frotn', 'frton', 
      'frnot', 'fronnt', 'ffront', 'frontt', 'frot', 'frontbody', 'frontside',
      'chest', 'torso'
    ];
    const isFront = 
      words.some(w => frontKeywords.includes(w)) ||
      hasFuzzyWord('front', 2) ||
      containsSub('front') ||
      containsSub('frnt') ||
      containsSub('fornt') ||
      (words.includes('f') && (words.includes('body') || words.includes('panel') || words.includes('torso') || words.includes('01') || words.includes('1')));

    if (isFront && !containsSub('back') && !hasSleeveWord) {
      if (containsSub('without') || containsSub('no logo') || containsSub('nologo') || containsSub('nolog') || containsSub('plain')) {
        return 'front_no_logo';
      }
      return 'front';
    }

    // 4. BACK PANEL (Handles: back, bak, bck, baack, bakk, bcak, rear, reverse, 02)
    const backKeywords = [
      'back', 'bak', 'bck', 'baack', 'bakk', 'bcak', 'bark', 'bka', 
      'bac', 'bckk', 'backk', 'backbody', 'backside', 'rear', 'reverse'
    ];
    const isBack = 
      words.some(w => backKeywords.includes(w)) ||
      hasFuzzyWord('back', 1) ||
      containsSub('back') ||
      containsSub('bak') ||
      containsSub('bck') ||
      (words.includes('b') && (words.includes('body') || words.includes('panel') || words.includes('torso') || words.includes('02') || words.includes('2')));

    if (isBack && !containsSub('front') && !hasSleeveWord) {
      return 'back';
    }

    // 5. NUMERIC / SHORTCODE FALLBACK (e.g. 1.png, 01.png, 02.png, 03.png, 04.png, 05.png)
    if (words.length === 1) {
      const w = words[0];
      if (w === '1' || w === '01' || w === 'f') return 'front';
      if (w === '2' || w === '02' || w === 'b') return 'back';
      if (w === '3' || w === '03' || w === 'l' || w === 'ls') return 'sleeveLeft_both';
      if (w === '4' || w === '04' || w === 'r' || w === 'rs') return 'sleeveRight_both';
      if (w === '5' || w === '05' || w === 'c') return 'collar';
    }

    return null;
  };

  const processZipFile = async (file: File) => {
    try {
      const JSZip = (await import('jszip')).default;
      const zip = new JSZip();
      const loadedZip = await zip.loadAsync(file);
      
      const newConfig = {
        front: { ...designConfig.front },
        back: { ...designConfig.back },
        collar: { ...designConfig.collar },
        sleeveLeft: { ...designConfig.sleeveLeft },
        sleeveRight: { ...designConfig.sleeveRight },
        a4Print: { ...designConfig.a4Print },
      };
      
      let importedCount = 0;
      const importedNames: string[] = [];

      // Check for manifest.json
      const manifestEntry = loadedZip.file('manifest.json') || Object.values(loadedZip.files).find(f => f.name.toLowerCase().endsWith('manifest.json'));
      if (manifestEntry) {
        try {
          const manifestText = await manifestEntry.async('text');
          const manifestData = JSON.parse(manifestText);
          if (manifestData.sleeveType === 'full') {
            setPreviewSleeveType('full');
          } else if (manifestData.sleeveType === 'half') {
            setPreviewSleeveType('half');
          }
        } catch (mErr) {
          console.warn('Failed to parse manifest.json from zip:', mErr);
        }
      }

      for (const [filename, zipEntry] of Object.entries(loadedZip.files)) {
        if (zipEntry.dir) continue;
        if (filename.includes('__MACOSX') || filename.split('/').some(p => p.startsWith('.'))) continue;
        
        const pathParts = filename.split('/');
        const baseFilename = pathParts[pathParts.length - 1];
        const lowerBase = baseFilename.toLowerCase();
        
        if (!lowerBase.endsWith('.png') && !lowerBase.endsWith('.jpg') && !lowerBase.endsWith('.jpeg') && !lowerBase.endsWith('.webp')) {
          continue;
        }

        const target = classifyZipPanelFile(filename);
        if (!target) continue;

        const base64Data = await zipEntry.async('base64');
        const mimeType = lowerBase.endsWith('.png') ? 'image/png' : lowerBase.endsWith('.webp') ? 'image/webp' : 'image/jpeg';
        const dataUrl = `data:${mimeType};base64,${base64Data}`;

        switch (target) {
          case 'front':
            newConfig.front.uploadedFileUrl = dataUrl;
            newConfig.front.backgroundType = 'upload';
            importedCount++;
            importedNames.push(`Front (${baseFilename})`);
            break;

          case 'front_no_logo':
            newConfig.front.uploadedFileNoLogoUrl = dataUrl;
            if (metadata) {
              (metadata as any).frontWithoutLogoUrl = dataUrl;
              (metadata as any).frontWithoutLogoFileName = baseFilename;
            }
            importedCount++;
            importedNames.push(`Front Without Logo (${baseFilename})`);
            break;

          case 'back':
            newConfig.back.uploadedFileUrl = dataUrl;
            newConfig.back.backgroundType = 'upload';
            importedCount++;
            importedNames.push(`Back (${baseFilename})`);
            break;

          case 'collar':
            newConfig.collar.uploadedFileUrl = dataUrl;
            newConfig.collar.backgroundType = 'upload';
            newConfig.collar.generatedStyle = 'solid';
            if (!newConfig.trim) {
              newConfig.trim = {
                collar: { color: newConfig.collar.generatedColor1 || '#0A192F', uploadedUrl: dataUrl },
                placket: { color: newConfig.collar.generatedColor1 || '#0A192F', uploadedUrl: null },
                sleeveStripe: { enabled: false, color: '#171717', uploadedUrl: null, height: 2.0, fillType: 'solid' }
              };
            } else {
              newConfig.trim.collar = {
                ...newConfig.trim.collar,
                uploadedUrl: dataUrl
              };
            }
            importedCount++;
            importedNames.push(`Collar (${baseFilename})`);
            if (typeof Image !== 'undefined') {
              const img = new Image();
              img.onload = () => {
                logoImagesRef.current[dataUrl] = img;
                const edgeColor = sampleImageEdgeColor(img);
                if (edgeColor) {
                  onDesignConfigChange({
                    ...newConfig,
                    collar: {
                      ...newConfig.collar,
                      generatedColor1: edgeColor
                    },
                    trim: {
                      ...(newConfig.trim || {}),
                      collar: {
                        ...(newConfig.trim?.collar || { color: edgeColor, uploadedUrl: dataUrl }),
                        color: edgeColor,
                        uploadedUrl: dataUrl
                      }
                    }
                  });
                }
                setPrefTrigger(prev => prev + 1);
              };
              img.src = dataUrl;
            }
            break;

          case 'sleeveLeft_half':
            newConfig.sleeveLeft.uploadedFileHalfUrl = dataUrl;
            newConfig.sleeveLeft.uploadedFileUrl = dataUrl;
            newConfig.sleeveLeft.backgroundType = 'upload';
            importedCount++;
            importedNames.push(`Left Half Sleeve (${baseFilename})`);
            break;

          case 'sleeveLeft_full':
            newConfig.sleeveLeft.uploadedFileFullUrl = dataUrl;
            newConfig.sleeveLeft.uploadedFileUrl = dataUrl;
            newConfig.sleeveLeft.backgroundType = 'upload';
            importedCount++;
            importedNames.push(`Left Full Sleeve (${baseFilename})`);
            break;

          case 'sleeveLeft_both':
            newConfig.sleeveLeft.uploadedFileHalfUrl = dataUrl;
            newConfig.sleeveLeft.uploadedFileFullUrl = dataUrl;
            newConfig.sleeveLeft.uploadedFileUrl = dataUrl;
            newConfig.sleeveLeft.backgroundType = 'upload';
            importedCount++;
            importedNames.push(`Left Sleeve (${baseFilename})`);
            break;

          case 'sleeveRight_half':
            newConfig.sleeveRight.uploadedFileHalfUrl = dataUrl;
            newConfig.sleeveRight.uploadedFileUrl = dataUrl;
            newConfig.sleeveRight.backgroundType = 'upload';
            importedCount++;
            importedNames.push(`Right Half Sleeve (${baseFilename})`);
            break;

          case 'sleeveRight_full':
            newConfig.sleeveRight.uploadedFileFullUrl = dataUrl;
            newConfig.sleeveRight.uploadedFileUrl = dataUrl;
            newConfig.sleeveRight.backgroundType = 'upload';
            importedCount++;
            importedNames.push(`Right Full Sleeve (${baseFilename})`);
            break;

          case 'sleeveRight_both':
            newConfig.sleeveRight.uploadedFileHalfUrl = dataUrl;
            newConfig.sleeveRight.uploadedFileFullUrl = dataUrl;
            newConfig.sleeveRight.uploadedFileUrl = dataUrl;
            newConfig.sleeveRight.backgroundType = 'upload';
            importedCount++;
            importedNames.push(`Right Sleeve (${baseFilename})`);
            break;

          case 'sleeve_both_half':
            newConfig.sleeveLeft.uploadedFileHalfUrl = dataUrl;
            newConfig.sleeveLeft.backgroundType = 'upload';
            newConfig.sleeveRight.uploadedFileHalfUrl = dataUrl;
            newConfig.sleeveRight.backgroundType = 'upload';
            importedCount += 2;
            importedNames.push(`Both Sleeves (Half) (${baseFilename})`);
            break;

          case 'sleeve_both_full':
            newConfig.sleeveLeft.uploadedFileFullUrl = dataUrl;
            newConfig.sleeveLeft.backgroundType = 'upload';
            newConfig.sleeveRight.uploadedFileFullUrl = dataUrl;
            newConfig.sleeveRight.backgroundType = 'upload';
            importedCount += 2;
            importedNames.push(`Both Sleeves (Full) (${baseFilename})`);
            break;

          case 'sleeve_both_all':
            newConfig.sleeveLeft.uploadedFileHalfUrl = dataUrl;
            newConfig.sleeveLeft.uploadedFileFullUrl = dataUrl;
            newConfig.sleeveLeft.backgroundType = 'upload';
            newConfig.sleeveRight.uploadedFileHalfUrl = dataUrl;
            newConfig.sleeveRight.uploadedFileFullUrl = dataUrl;
            newConfig.sleeveRight.backgroundType = 'upload';
            importedCount += 2;
            importedNames.push(`Both Sleeves (${baseFilename})`);
            break;
        }
      }

      if (importedCount > 0) {
        onDesignConfigChange(newConfig);
        toast.success(`Successfully imported ${importedCount} panels from ZIP!`);
        alert(`Successfully imported ${importedCount} panels from ZIP:\n\n` + importedNames.map(n => `• ${n}`).join('\n'));
      } else {
        alert(
          'No matching panel graphics found in ZIP file.\n\n' +
          'Smart Importer searches for:\n' +
          '• Front (e.g. Front, Frnt, Fornt, Font, 01)\n' +
          '• Back (e.g. Back, Bak, Bck, 02)\n' +
          '• Left Sleeve (e.g. Left Sleeve, L_Sleeve, LHS, 03)\n' +
          '• Right Sleeve (e.g. Right Sleeve, R_Sleeve, RHS, 04)\n' +
          '• Collar (e.g. Collar, Colar, Coller, Neck, Rib, 05)'
        );
      }
    } catch (err) {
      console.error('Failed to import ZIP:', err);
      alert('Error parsing ZIP file. Make sure it is a valid zip archive.');
    }
  };

  const handleZipImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      await processZipFile(file);
    } finally {
      e.target.value = '';
    }
  };

  // Global Window Drag & Drop for CorelDRAW ZIP packages
  useEffect(() => {
    if (typeof window !== 'undefined' && window.location.search.includes('corel_export')) {
      toast.info('⚡ CorelDRAW Exporter connected! Drop your ZIP file anywhere on screen to load all panels into 3D.', { duration: 8000 });
    }

    const handleWindowDragOver = (e: DragEvent) => {
      e.preventDefault();
      if (e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files')) {
        setIsWindowDragging(true);
      }
    };

    const handleWindowDragLeave = (e: DragEvent) => {
      e.preventDefault();
      if (e.clientX <= 0 || e.clientY <= 0 || e.clientX >= window.innerWidth || e.clientY >= window.innerHeight) {
        setIsWindowDragging(false);
      }
    };

    const handleWindowDrop = async (e: DragEvent) => {
      e.preventDefault();
      setIsWindowDragging(false);
      const file = e.dataTransfer?.files?.[0];
      if (!file) return;

      if (file.name.toLowerCase().endsWith('.zip') || file.type.includes('zip')) {
        await processZipFile(file);
      }
    };

    window.addEventListener('dragover', handleWindowDragOver);
    window.addEventListener('dragleave', handleWindowDragLeave);
    window.addEventListener('drop', handleWindowDrop);

    return () => {
      window.removeEventListener('dragover', handleWindowDragOver);
      window.removeEventListener('dragleave', handleWindowDragLeave);
      window.removeEventListener('drop', handleWindowDrop);
    };
  }, []);

  // Clipboard Paste handler (Ctrl+V)
  useEffect(() => {
    const handlePaste = async (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of Array.from(items)) {
        if (item.kind === 'file') {
          const file = item.getAsFile();
          if (file) {
            if (file.name.toLowerCase().endsWith('.zip') || file.type.includes('zip')) {
              e.preventDefault();
              await processZipFile(file);
              return;
            }
          }
        }
      }
    };
    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, []);

  const handlePaletteFill = (color: string) => {
    if (activeTool === 'text') {
      const configKey = activeTextLayer === 'name' ? 'nameConfig' : activeTextLayer === 'number' ? 'numberConfig' : 'sizeTagConfig';
      const current = activePanel[configKey];
      if (current) {
        updateActivePanel({ [configKey]: { ...current, color } });
      }
    } else {
      updateActivePanel({ generatedColor1: color });
    }
  };

  const handlePaletteStroke = (color: string) => {
    if (activeTool === 'text') {
      const configKey = activeTextLayer === 'name' ? 'nameConfig' : activeTextLayer === 'number' ? 'numberConfig' : 'sizeTagConfig';
      const current = activePanel[configKey];
      if (current) {
        updateActivePanel({ [configKey]: { ...current, strokeColor: color } });
      }
    } else {
      updateActivePanel({ generatedColor2: color });
    }
  };

  const handlePaletteGradient = (stops: string[]) => {
    const targetLayer: 'name' | 'number' = activeTextLayer || (activePanel.nameConfig?.enabled ? 'name' : 'number');
    updateTextConfig(targetLayer, {
      fillType: 'gradient',
      gradientStops: stops,
      gradientColor1: stops[0],
      gradientColor2: stops[stops.length - 1]
    });
  };

  // Helper to handle double right-click image import across mouse events
  const handleRightClickGesture = (
    e: React.MouseEvent,
    specificPanel?: 'front' | 'back' | 'sleeveLeft' | 'sleeveRight' | 'a4Print' | 'collar'
  ) => {
    e.preventDefault();
    e.stopPropagation();
    const targetPanelKey = specificPanel || (activeTab === 'dual' ? dualActivePanel : activeTab);
    const now = Date.now();

    // Guard against duplicate triggers from mousedown + contextmenu within 400ms
    if (now - lastRightClickActionTimeRef.current < 400) return;

    const prev = rightClickTrackerRef.current;
    if (prev.panel === targetPanelKey && now - prev.time < 500) {
      // Double Right Click detected -> Import image!
      rightClickTrackerRef.current = { panel: '', time: 0 };
      lastRightClickActionTimeRef.current = now;

      if (specificPanel && activeTab === 'dual' && dualActivePanel !== specificPanel) {
        setDualActivePanel(specificPanel);
      }

      fileInputRef.current?.click();
    } else {
      rightClickTrackerRef.current = { panel: targetPanelKey, time: now };
    }
  };

  const handleCanvasContextMenu = (
    e: React.MouseEvent<HTMLCanvasElement>,
    specificPanel?: 'front' | 'back' | 'sleeveLeft' | 'sleeveRight' | 'a4Print' | 'collar'
  ) => {
    handleRightClickGesture(e, specificPanel);
  };

  const handleCanvasMouseDown = (
    e: React.MouseEvent<HTMLCanvasElement>, 
    specificPanel?: 'front' | 'back' | 'sleeveLeft' | 'sleeveRight' | 'a4Print' | 'collar'
  ) => {
    // Intercept Right Click (button === 2) for Double Right Click Image Upload
    if (e.button === 2) {
      handleRightClickGesture(e, specificPanel);
      return;
    }

    if (spaceKeyPressed || activeTool === 'pan' || e.button === 1) {
      e.preventDefault();
      setIsPanning(true);
      panStartRef.current = {
        startX: e.clientX,
        startY: e.clientY,
        initialPanX: panOffset.x,
        initialPanY: panOffset.y
      };
      return;
    }
    if (activeTab === 'threeD') return;

    const targetCanvas = e.currentTarget;
    if (!targetCanvas) return;

    // Blur any active input or select so keyboard shortcuts (like Ctrl+Z, Ctrl+R, G) are immediately available
    if (document.activeElement && (document.activeElement as HTMLElement).blur) {
      const tag = document.activeElement.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
        (document.activeElement as HTMLElement).blur();
      }
    }

    const targetPanelKey = specificPanel || (activeTab === 'dual' ? dualActivePanel : activeTab);
    const panelConfig = (designConfig[targetPanelKey as keyof ArtDesignConfig] || activePanel) as PanelConfig;

    if (activeTab === 'dual' && specificPanel && dualActivePanel !== specificPanel) {
      setDualActivePanel(specificPanel);
    }

    const rect = targetCanvas.getBoundingClientRect();
    const currentRulerOffset = rulersEnabled ? Math.round(0.55 * scale) : 0;
    const rawClickX = (e.clientX - rect.left) / zoom;
    const rawClickY = (e.clientY - rect.top) / zoom;

    // 1. Click Top-Left Corner Junction (0..rulerOffset) to cycle unit (Photoshop-style)!
    if (currentRulerOffset > 0 && rawClickX <= currentRulerOffset && rawClickY <= currentRulerOffset) {
      cycleRulerUnit();
      return;
    }

    // 2. Drag down from Top Ruler -> Pull new HORIZONTAL guideline
    if (currentRulerOffset > 0 && rawClickY <= currentRulerOffset && rawClickX > currentRulerOffset) {
      if (lockGuidelines) {
        toast.info('Guidelines are locked (Default). Unlock guidelines to add or drag them.', {
          action: {
            label: 'Unlock',
            onClick: () => handleToggleLockGuidelines()
          }
        });
        return;
      }
      const newGuide: DraggingGuideState = {
        type: 'horizontal',
        isNew: true,
        currentValInches: 0,
        isDeleting: false,
        panelKey: targetPanelKey as any
      };
      draggingGuideRef.current = newGuide;
      setDraggingGuide(newGuide);
      setMouseClientPos({ x: e.clientX, y: e.clientY });
      e.preventDefault();
      return;
    }

    // 3. Drag right from Left Ruler -> Pull new VERTICAL guideline
    if (currentRulerOffset > 0 && rawClickX <= currentRulerOffset && rawClickY > currentRulerOffset) {
      if (lockGuidelines) {
        toast.info('Guidelines are locked (Default). Unlock guidelines to add or drag them.', {
          action: {
            label: 'Unlock',
            onClick: () => handleToggleLockGuidelines()
          }
        });
        return;
      }
      const newGuide: DraggingGuideState = {
        type: 'vertical',
        isNew: true,
        currentValInches: 0,
        isDeleting: false,
        panelKey: targetPanelKey as any
      };
      draggingGuideRef.current = newGuide;
      setDraggingGuide(newGuide);
      setMouseClientPos({ x: e.clientX, y: e.clientY });
      e.preventDefault();
      return;
    }

    const canvasX = rawClickX - currentRulerOffset;
    const canvasY = rawClickY - currentRulerOffset;

    // 4. Hit-test existing guidelines on artwork area (within 6px) to drag/edit or remove them (only when unlocked)!
    if (!lockGuidelines) {
      const curGuides = panelConfig.guidelines || { vertical: [], horizontal: [] };
      const hIndex = (curGuides.horizontal || []).findIndex(val => Math.abs((val * scale) - canvasY) <= 6);
      if (hIndex !== -1) {
        const guideState: DraggingGuideState = {
          type: 'horizontal',
          isNew: false,
          originalIndex: hIndex,
          originalValue: curGuides.horizontal[hIndex],
          currentValInches: curGuides.horizontal[hIndex],
          isDeleting: false,
          panelKey: targetPanelKey as any
        };
        draggingGuideRef.current = guideState;
        setDraggingGuide(guideState);
        setMouseClientPos({ x: e.clientX, y: e.clientY });
        e.preventDefault();
        return;
      }

      const vIndex = (curGuides.vertical || []).findIndex(val => Math.abs((val * scale) - canvasX) <= 6);
      if (vIndex !== -1) {
        const guideState: DraggingGuideState = {
          type: 'vertical',
          isNew: false,
          originalIndex: vIndex,
          originalValue: curGuides.vertical[vIndex],
          currentValInches: curGuides.vertical[vIndex],
          isDeleting: false,
          panelKey: targetPanelKey as any
        };
        draggingGuideRef.current = guideState;
        setDraggingGuide(guideState);
        setMouseClientPos({ x: e.clientX, y: e.clientY });
        e.preventDefault();
        return;
      }
    }

    const pad = 14;

    // Check hit test for Player Name on this panel
    const nameKey = `${targetPanelKey}-name`;
    const nameBox = textBoundingBoxesRef.current[nameKey] || textBoundingBoxesRef.current['name'];
    if (nameBox && panelConfig.nameConfig?.enabled) {
      if (
        canvasX >= nameBox.x - pad &&
        canvasX <= nameBox.x + nameBox.w + pad &&
        canvasY >= nameBox.y - pad &&
        canvasY <= nameBox.y + nameBox.h + pad
      ) {
        setActiveTextLayer('name');
        setActiveTool('text');
        isDraggingTextRef.current = true;
        hasMovedTextRef.current = false;
        dragStartMousePosRef.current = { x: canvasX, y: canvasY };
        dragStartTextPosRef.current = {
          x: panelConfig.nameConfig.xPos !== undefined ? panelConfig.nameConfig.xPos : 50,
          y: panelConfig.nameConfig.yPos
        };
        dragStartConfigRef.current = JSON.parse(JSON.stringify(designConfig)); // snapshot for undo
        setPrefTrigger(prev => prev + 1);
        return;
      }
    }

    // Check hit test for Player Number on this panel
    const numKey = `${targetPanelKey}-number`;
    const numBox = textBoundingBoxesRef.current[numKey] || textBoundingBoxesRef.current['number'];
    if (numBox && panelConfig.numberConfig?.enabled) {
      if (
        canvasX >= numBox.x - pad &&
        canvasX <= numBox.x + numBox.w + pad &&
        canvasY >= numBox.y - pad &&
        canvasY <= numBox.y + numBox.h + pad
      ) {
        setActiveTextLayer('number');
        setActiveTool('text');
        isDraggingTextRef.current = true;
        hasMovedTextRef.current = false;
        dragStartMousePosRef.current = { x: canvasX, y: canvasY };
        dragStartTextPosRef.current = {
          x: panelConfig.numberConfig.xPos !== undefined ? panelConfig.numberConfig.xPos : 50,
          y: panelConfig.numberConfig.yPos
        };
        dragStartConfigRef.current = JSON.parse(JSON.stringify(designConfig)); // snapshot for undo
        setPrefTrigger(prev => prev + 1);
        return;
      }
    }

    // If clicked outside text and Move Artwork mode (or Alt key) is active on an uploaded panel, drag uploaded artwork
    const panelBgUrl = targetPanelKey.startsWith('sleeve')
      ? (previewSleeveType === 'full' ? (panelConfig.uploadedFileFullUrl || panelConfig.uploadedFileUrl) : (panelConfig.uploadedFileHalfUrl || panelConfig.uploadedFileUrl))
      : panelConfig.uploadedFileUrl;
    if ((editArtworkMode || e.altKey) && panelConfig.backgroundType === 'upload' && panelBgUrl) {
      setActiveTextLayer(null);
      isDraggingBgRef.current = true;
      hasMovedBgRef.current = false;
      dragStartMousePosRef.current = { x: canvasX, y: canvasY };
      dragStartBgPosRef.current = {
        x: panelConfig.bgX ?? 0,
        y: panelConfig.bgY ?? 0
      };
      dragStartConfigRef.current = JSON.parse(JSON.stringify(designConfig));
      setPrefTrigger(prev => prev + 1);
      return;
    }

    // If clicked on canvas outside text, deselect text layer
    setActiveTextLayer(null);
    setPrefTrigger(prev => prev + 1);
  };

  const handleCanvasMouseUp = () => {
    // 1. Finish dragging guideline
    if (draggingGuideRef.current) {
      const guide = draggingGuideRef.current;
      draggingGuideRef.current = null;
      setDraggingGuide(null);

      const targetKey = guide.panelKey;
      const targetPanel = (designConfig[targetKey as keyof ArtDesignConfig] || activePanel) as PanelConfig;
      const curGuides = targetPanel.guidelines || { vertical: [], horizontal: [] };

      if (guide.isDeleting) {
        if (!guide.isNew && guide.originalIndex !== undefined) {
          if (guide.type === 'horizontal') {
            const nextH = (curGuides.horizontal || []).filter((_, idx) => idx !== guide.originalIndex);
            onDesignConfigChange({
              ...designConfig,
              [targetKey]: {
                ...targetPanel,
                guidelines: { ...curGuides, horizontal: nextH }
              }
            });
            toast.success('Guideline removed');
          } else {
            const nextV = (curGuides.vertical || []).filter((_, idx) => idx !== guide.originalIndex);
            onDesignConfigChange({
              ...designConfig,
              [targetKey]: {
                ...targetPanel,
                guidelines: { ...curGuides, vertical: nextV }
              }
            });
            toast.success('Guideline removed');
          }
        }
      } else {
        const roundedVal = Math.round(guide.currentValInches * 10) / 10;
        const maxDim = guide.type === 'horizontal' ? physicalHeight : physicalWidth;
        if (roundedVal >= 0.2 && roundedVal <= maxDim - 0.2) {
          if (guide.type === 'horizontal') {
            let nextH = [...(curGuides.horizontal || [])];
            if (guide.isNew) {
              nextH.push(roundedVal);
              toast.success(`Guideline added at ${roundedVal}"`);
            } else if (guide.originalIndex !== undefined) {
              nextH[guide.originalIndex] = roundedVal;
            }
            nextH = Array.from(new Set(nextH)).sort((a, b) => a - b);
            onDesignConfigChange({
              ...designConfig,
              [targetKey]: {
                ...targetPanel,
                guidelines: { ...curGuides, horizontal: nextH }
              }
            });
          } else {
            let nextV = [...(curGuides.vertical || [])];
            if (guide.isNew) {
              nextV.push(roundedVal);
              toast.success(`Guideline added at ${roundedVal}"`);
            } else if (guide.originalIndex !== undefined) {
              nextV[guide.originalIndex] = roundedVal;
            }
            nextV = Array.from(new Set(nextV)).sort((a, b) => a - b);
            onDesignConfigChange({
              ...designConfig,
              [targetKey]: {
                ...targetPanel,
                guidelines: { ...curGuides, vertical: nextV }
              }
            });
          }
        }
      }
      return;
    }

    // 2. Push ONE undo snapshot for text or artwork dragging, ONLY if position actually changed
    if (isDraggingBgRef.current) {
      isDraggingBgRef.current = false;
      if (hasMovedBgRef.current && dragStartConfigRef.current) {
        const snapshot = dragStartConfigRef.current;
        dragStartConfigRef.current = null;
        if (JSON.stringify(snapshot) !== JSON.stringify(designConfigRef.current)) {
          const nextStack = [...undoStackRef.current.slice(-29), snapshot];
          undoStackRef.current = nextStack;
          setUndoStack(nextStack);
          redoStackRef.current = [];
          setRedoStack([]);
        }
      } else {
        dragStartConfigRef.current = null;
      }
      hasMovedBgRef.current = false;
      setCanvasCursor(editArtworkMode ? 'grab' : 'default');
    }

    if (isDraggingTextRef.current) {
      isDraggingTextRef.current = false;
      if (hasMovedTextRef.current && dragStartConfigRef.current) {
        const snapshot = dragStartConfigRef.current;
        dragStartConfigRef.current = null;
        if (JSON.stringify(snapshot) !== JSON.stringify(designConfigRef.current)) {
          const nextStack = [...undoStackRef.current.slice(-29), snapshot];
          undoStackRef.current = nextStack;
          setUndoStack(nextStack);
          redoStackRef.current = [];
          setRedoStack([]);
        }
      } else {
        dragStartConfigRef.current = null;
      }
      hasMovedTextRef.current = false;
    }
  };

  const handleCanvasDoubleClick = (
    e: React.MouseEvent<HTMLCanvasElement>, 
    specificPanel?: 'front' | 'back' | 'sleeveLeft' | 'sleeveRight' | 'a4Print' | 'collar'
  ) => {
    e.stopPropagation();
    e.preventDefault();
    const targetCanvas = e.currentTarget;
    if (!targetCanvas) return;

    const targetPanelKey = specificPanel || (activeTab === 'dual' ? dualActivePanel : activeTab);
    if (specificPanel && activeTab === 'dual' && dualActivePanel !== specificPanel) {
      setDualActivePanel(specificPanel);
    }

    const panelConfig = (designConfig[targetPanelKey as keyof ArtDesignConfig] || activePanel) as PanelConfig;
    const rect = targetCanvas.getBoundingClientRect();
    const currentRulerOffset = rulersEnabled ? Math.round(0.55 * scale) : 0;
    const canvasX = (e.clientX - rect.left) / zoom - currentRulerOffset;
    const canvasY = (e.clientY - rect.top) / zoom - currentRulerOffset;
    const pad = 16;

    // 1. Check hit test for Player Name
    const nameKey = `${targetPanelKey}-name`;
    const nameBox = textBoundingBoxesRef.current[nameKey] || textBoundingBoxesRef.current['name'];
    if (nameBox && panelConfig.nameConfig?.enabled) {
      if (
        canvasX >= nameBox.x - pad &&
        canvasX <= nameBox.x + nameBox.w + pad &&
        canvasY >= nameBox.y - pad &&
        canvasY <= nameBox.y + nameBox.h + pad
      ) {
        setActiveTextLayer('name');
        setTextEditorModal({
          isOpen: true,
          targetLayer: 'name',
          panelKey: targetPanelKey as any
        });
        return;
      }
    }

    // 2. Check hit test for Player Number
    const numKey = `${targetPanelKey}-number`;
    const numBox = textBoundingBoxesRef.current[numKey] || textBoundingBoxesRef.current['number'];
    if (numBox && panelConfig.numberConfig?.enabled) {
      if (
        canvasX >= numBox.x - pad &&
        canvasX <= numBox.x + numBox.w + pad &&
        canvasY >= numBox.y - pad &&
        canvasY <= numBox.y + numBox.h + pad
      ) {
        setActiveTextLayer('number');
        setTextEditorModal({
          isOpen: true,
          targetLayer: 'number',
          panelKey: targetPanelKey as any
        });
        return;
      }
    }

    // 3. Double Left-Click on canvas opens Popup Editor (ArtboardFillModal)
    setArtboardFillModal({
      isOpen: true,
      panelKey: targetPanelKey as any
    });
  };

  // Triple-click gesture listener to open Artboard Fill Colors & Gradients popup
  const handleArtboardGestureClick = (
    e: React.MouseEvent,
    specificPanel?: 'front' | 'back' | 'sleeveLeft' | 'sleeveRight' | 'a4Print' | 'collar'
  ) => {
    const targetPanelKey = specificPanel || (activeTab === 'dual' ? dualActivePanel : activeTab);
    const now = Date.now();
    const tracker = clickTrackerRef.current;

    let isTriple = false;
    if (e.detail >= 3) {
      isTriple = true;
    } else if (tracker.panel === targetPanelKey && now - tracker.time < 500) {
      tracker.count += 1;
      tracker.time = now;
      if (tracker.count >= 3) {
        isTriple = true;
        tracker.count = 0;
      }
    } else {
      tracker.panel = targetPanelKey;
      tracker.count = 1;
      tracker.time = now;
    }

    if (isTriple) {
      if (doubleClickTimerRef.current) {
        clearTimeout(doubleClickTimerRef.current);
        doubleClickTimerRef.current = null;
      }
      e.preventDefault();
      e.stopPropagation();
      if (specificPanel && activeTab === 'dual' && dualActivePanel !== specificPanel) {
        setDualActivePanel(specificPanel);
      }
      setArtboardFillModal({
        isOpen: true,
        panelKey: targetPanelKey as any
      });
    }
  };

  const handleCanvasMouseMove = (e: React.MouseEvent<HTMLCanvasElement>, specificPanel?: 'front' | 'back' | 'sleeveLeft' | 'sleeveRight' | 'a4Print' | 'collar') => {
    const targetCanvas = e.currentTarget;
    if (!targetCanvas) return;
    const rect = targetCanvas.getBoundingClientRect();
    const mouseX = e.clientX - rect.left;
    const mouseY = e.clientY - rect.top;

    const targetPanelKey = specificPanel || (activeTab === 'dual' ? dualActivePanel : activeTab);
    const panelConfig = (designConfig[targetPanelKey as keyof ArtDesignConfig] || activePanel) as PanelConfig;

    const currentRulerOffset = rulersEnabled ? Math.round(0.55 * scale) : 0;
    const rawX = mouseX / zoom;
    const rawY = mouseY / zoom;
    const canvasX = rawX - currentRulerOffset;
    const canvasY = rawY - currentRulerOffset;

    setMouseClientPos({ x: e.clientX, y: e.clientY });

    // 1. Actively dragging a guideline (from ruler or existing)
    if (draggingGuideRef.current) {
      const guide = draggingGuideRef.current;
      if (guide.type === 'horizontal') {
        const valInches = Math.max(0, canvasY / scale);
        // Dragged onto or above top ruler -> mark as deleting
        const isDeleting = rawY <= currentRulerOffset + 3 || valInches < 0.1;
        guide.currentValInches = valInches;
        guide.isDeleting = isDeleting;
        setDraggingGuide({ ...guide });
        setCanvasCursor(isDeleting ? 'not-allowed' : 'row-resize');
      } else {
        const valInches = Math.max(0, canvasX / scale);
        // Dragged onto or left of left ruler -> mark as deleting
        const isDeleting = rawX <= currentRulerOffset + 3 || valInches < 0.1;
        guide.currentValInches = valInches;
        guide.isDeleting = isDeleting;
        setDraggingGuide({ ...guide });
        setCanvasCursor(isDeleting ? 'not-allowed' : 'col-resize');
      }
      return;
    }

    // 2. Dynamic hover cursor when not dragging
    if (!isDraggingTextRef.current && !isDraggingBgRef.current) {
      if (currentRulerOffset > 0) {
        if (!lockGuidelines && rawY <= currentRulerOffset && rawX > currentRulerOffset) {
          setCanvasCursor('row-resize');
        } else if (!lockGuidelines && rawX <= currentRulerOffset && rawY > currentRulerOffset) {
          setCanvasCursor('col-resize');
        } else if (!lockGuidelines) {
          const curGuides = panelConfig.guidelines || { vertical: [], horizontal: [] };
          const nearH = (curGuides.horizontal || []).some(val => Math.abs((val * scale) - canvasY) <= 6);
          const nearV = (curGuides.vertical || []).some(val => Math.abs((val * scale) - canvasX) <= 6);
          if (nearH) {
            setCanvasCursor('row-resize');
          } else if (nearV) {
            setCanvasCursor('col-resize');
          } else {
            setCanvasCursor(editArtworkMode ? 'grab' : activeTextLayer ? 'move' : 'default');
          }
        } else {
          setCanvasCursor(editArtworkMode ? 'grab' : activeTextLayer ? 'move' : 'default');
        }
      } else {
        setCanvasCursor(editArtworkMode ? 'grab' : activeTextLayer ? 'move' : 'default');
      }
    }

    // 2b. Direct Uploaded Artwork dragging (inches)
    if (isDraggingBgRef.current) {
      const deltaCanvasX = canvasX - dragStartMousePosRef.current.x;
      const deltaCanvasY = canvasY - dragStartMousePosRef.current.y;
      if (!hasMovedBgRef.current) {
        if (Math.hypot(deltaCanvasX, deltaCanvasY) < 3) {
          return;
        }
        hasMovedBgRef.current = true;
      }
      setCanvasCursor('grabbing');
      const deltaInX = deltaCanvasX / (scale || 1);
      const deltaInY = deltaCanvasY / (scale || 1);
      const newBgX = Math.round((dragStartBgPosRef.current.x + deltaInX) * 20) / 20;
      const newBgY = Math.round((dragStartBgPosRef.current.y + deltaInY) * 20) / 20;

      onDesignConfigChange({
        ...designConfig,
        [targetPanelKey]: {
          ...panelConfig,
          bgX: Number(newBgX.toFixed(2)),
          bgY: Number(newBgY.toFixed(2)),
        }
      });
      return;
    }

    // 3. Text dragging
    if (isDraggingTextRef.current && activeTextLayer) {
      const deltaCanvasX = canvasX - dragStartMousePosRef.current.x;
      const deltaCanvasY = canvasY - dragStartMousePosRef.current.y;

      // 4px drag threshold so simple click to select never shifts text position
      if (!hasMovedTextRef.current) {
        if (Math.hypot(deltaCanvasX, deltaCanvasY) < 4) {
          return;
        }
        hasMovedTextRef.current = true;
      }

      const dragPanelW =
        activeTab === 'dual'
          ? targetPanelKey === 'a4Print'
            ? a4SpreadWidth
            : targetPanelKey === 'collar'
            ? collarSpreadWidth
            : targetPanelKey === 'sleeveLeft' || targetPanelKey === 'sleeveRight'
            ? sleeveSpreadWidth
            : width
          : width;
      const dragPanelH =
        activeTab === 'dual'
          ? targetPanelKey === 'a4Print'
            ? a4SpreadHeight
            : targetPanelKey === 'collar'
            ? collarSpreadHeight
            : targetPanelKey === 'sleeveLeft' || targetPanelKey === 'sleeveRight'
            ? sleeveSpreadHeight
            : height
          : height;

      const deltaPercentX = (deltaCanvasX / (dragPanelW || width)) * 100;
      const deltaPercentY = (deltaCanvasY / (dragPanelH || height)) * 100;

      const newXPercent = Math.min(95, Math.max(5, Number((dragStartTextPosRef.current.x + deltaPercentX).toFixed(1))));
      const newYPercent = Math.min(95, Math.max(5, Number((dragStartTextPosRef.current.y + deltaPercentY).toFixed(1))));

      const configKey = activeTextLayer === 'name' ? 'nameConfig' : 'numberConfig';
      const shouldMoveX = targetPanelKey === 'front' || targetPanelKey === 'a4Print' || (panelConfig[configKey] as TextConfig)?.xPos !== undefined;

      onDesignConfigChange({
        ...designConfig,
        [targetPanelKey]: {
          ...panelConfig,
          [configKey]: {
            ...panelConfig[configKey],
            ...(shouldMoveX ? { xPos: newXPercent } : {}),
            yPos: newYPercent
          }
        }
      });
    }

    if (scale > 0 && zoom > 0) {
      setCursorPos({
        x: Math.max(0, canvasX / scale),
        y: Math.max(0, canvasY / scale)
      });
    }
  };

  const currentActiveLayer: 'name' | 'number' = activeTextLayer || (activePanel.nameConfig?.enabled ? 'name' : activePanel.numberConfig?.enabled ? 'number' : activePanel.nameConfig ? 'name' : 'number');
  const activeTextForToolbox = currentActiveLayer === 'number' ? activePanel.numberConfig : (activePanel.nameConfig || activePanel.numberConfig);
  const toolboxFillColor = activeTextForToolbox?.color || '#000000';
  const toolboxStrokeColor = activeTextForToolbox?.strokeColor || '#ffffff';

  const effectiveCanvasCursor = activeTool === 'zoom' 
    ? (altKeyPressed ? 'zoom-out' : 'zoom-in') 
    : (spaceKeyPressed || isPanning ? 'inherit' : canvasCursor);

  return (
    <div className="cd-studio-container fade-in">
      {/* Global Window Drag & Drop Overlay */}
      {isWindowDragging && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          background: 'rgba(15, 23, 42, 0.85)',
          backdropFilter: 'blur(8px)',
          WebkitBackdropFilter: 'blur(8px)',
          zIndex: 99999,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          pointerEvents: 'none',
        }}>
          <div style={{
            padding: '36px 48px',
            borderRadius: '20px',
            border: '3px dashed #E4572E',
            background: 'rgba(255, 255, 255, 0.08)',
            textAlign: 'center',
            color: '#FFFFFF',
            boxShadow: '0 20px 50px rgba(0,0,0,0.5)'
          }}>
            <FolderArchive size={64} style={{ color: '#E4572E', margin: '0 auto 16px' }} />
            <h2 style={{ fontSize: '24px', fontWeight: 800, marginBottom: '8px' }}>Drop CorelDRAW ZIP Package Here</h2>
            <p style={{ fontSize: '14px', color: '#CBD5E1' }}>Instantly auto-loads Front, Back, Sleeves, & Collar into 3D Studio!</p>
          </div>
        </div>
      )}

      {/* 1. COREL TOP MENU BAR */}
      <MenuBar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        zoom={zoom}
        onSetZoom={handleZoomChange}
        showGuidelines={showGuidelines}
        onToggleGuidelines={() => setShowGuidelines(prev => !prev)}
        lockGuidelines={lockGuidelines}
        onToggleLockGuidelines={handleToggleLockGuidelines}
        rulersEnabled={rulersEnabled}
        onToggleRulers={() => {
          setRulersEnabled(prev => {
            const next = !prev;
            localStorage.setItem('fivenest_pref_rulers', JSON.stringify(next));
            return next;
          });
        }}
        onOpenImport={() => fileInputRef.current?.click()}
        onOpenBulkImport={() => zipInputRef.current?.click()}
        onClearPanel={() => {
          if (activeTextLayer === 'name') {
            updateTextConfig('name', { enabled: false });
            setActiveTextLayer(null);
            setPrefTrigger(prev => prev + 1);
            toast.info('Player Name hidden');
            return;
          }
          if (activeTextLayer === 'number') {
            updateTextConfig('number', { enabled: false });
            setActiveTextLayer(null);
            setPrefTrigger(prev => prev + 1);
            toast.info('Player Number hidden');
            return;
          }
          if (activeTextLayer === 'sizeTag') {
            updateTextConfig('sizeTag', { enabled: false });
            setActiveTextLayer(null);
            setPrefTrigger(prev => prev + 1);
            toast.info('Size Tag hidden');
            return;
          }
          const targetTab = activeTab === 'threeD' ? 'front' : activeTab === 'dual' ? dualActivePanel : activeTab;
          if (targetTab.startsWith('sleeve')) {
            updateActivePanel({
              uploadedFileUrl: null,
              uploadedFileHalfUrl: null,
              uploadedFileFullUrl: null
            });
          } else {
            updateActivePanel({ uploadedFileUrl: null });
          }
          setPrefTrigger(prev => prev + 1);
          toast.info('Panel background removed');
        }}
        onOpenShortcutsModal={() => setShowShortcutsModal(true)}
      />

      {/* 2. COREL CONTEXT PROPERTY BAR */}
      <PropertyBar
        activeTool={activeTool}
        activeTab={activeTab}
        panel={activePanel}
        physicalWidth={physicalWidth}
        physicalHeight={physicalHeight}
        zoom={zoom}
        onSetZoom={handleZoomChange}
        onUpdatePanel={updateActivePanel}
        activeTextLayer={activeTextLayer as any}
        onSelectTextLayer={(layer) => {
          setActiveTextLayer(layer as any);
          setActiveTool('text');
        }}
        previewSleeveType={previewSleeveType}
        onSleeveTypeChange={handleSleeveTypeChange}
        customFonts={customFonts}
        onOpenGradientModal={(targetId) => {
          setGradientModalTarget(targetId);
          setIsGradientModalOpen(true);
        }}
        liveTextMetrics={liveTextMetrics}
      />

      {/* 3. MAIN WORKSPACE: CANVAS + RIGHT DOCKERS */}
      <div className="cd-workspace-main">
        {/* Left CorelDRAW ToolBox */}
        <ToolBox
          activeTool={activeTool}
          onSelectTool={setActiveTool}
          showGuidelines={showGuidelines}
          onToggleGuidelines={() => setShowGuidelines(prev => !prev)}
          lockGuidelines={lockGuidelines}
          onToggleLockGuidelines={handleToggleLockGuidelines}
          panelOutlineEnabled={panelOutlineConf.enabled ?? true}
          onTogglePanelOutline={handleTogglePanelOutline}
          fillColor={toolboxFillColor}
          strokeColor={toolboxStrokeColor}
          onUpdateFillColor={handleToolboxUpdateFillColor}
          onUpdateStrokeColor={handleToolboxUpdateStrokeColor}
          onSwapFillStroke={handleToolboxSwapFillStroke}
          onDefaultFillStroke={handleToolboxDefaultFillStroke}
        />

        <div className="cd-canvas-area" style={{ background: 'radial-gradient(ellipse at 50% 20%, rgba(228, 87, 46, 0.04) 0%, transparent 65%), repeating-linear-gradient(0deg, transparent, transparent 23px, rgba(0, 0, 0, 0.035) 23px, rgba(0, 0, 0, 0.035) 24px), repeating-linear-gradient(90deg, transparent, transparent 23px, rgba(0, 0, 0, 0.035) 23px, rgba(0, 0, 0, 0.035) 24px), #EDE9E3' }}>


          {/* 2D Canvas Mock Renderer */}
          <div 
            className="cd-canvas-container" 
            style={{ 
              display: 'flex',
              flexDirection: 'column', 
              alignItems: 'center',
              width: '100%',
              height: '100%',
              flex: '1 1 0%',
              minWidth: 0,
              minHeight: 0,
              gap: '12px',
              position: 'relative',
              border: isDragging ? '2px dashed var(--color-primary)' : 'none',
              background: isDragging ? 'rgba(155, 77, 255, 0.03)' : 'transparent',
              transition: 'all 0.2s ease-in-out'
            }}
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => {
          setIsDragging(false);
        }}
        onDrop={async (e) => {
          e.preventDefault();
          setIsDragging(false);
          const file = e.dataTransfer.files?.[0];
          if (!file) return;

          // Support direct drop of CorelDRAW exported ZIP package
          if (file.name.toLowerCase().endsWith('.zip') || file.type.includes('zip')) {
            await processZipFile(file);
            return;
          }

          if (file.type.startsWith('image/')) {
            const reader = new FileReader();
            reader.onload = (event) => {
              const url = event.target?.result as string;
              if (activeTab.startsWith('sleeve')) {
                if (previewSleeveType === 'full') {
                  updateActivePanel({
                    backgroundType: 'upload',
                    uploadedFileFullUrl: url
                  });
                } else {
                  updateActivePanel({
                    backgroundType: 'upload',
                    uploadedFileHalfUrl: url
                  });
                }
              } else {
                updateActivePanel({
                  backgroundType: 'upload',
                  uploadedFileUrl: url
                });
              }
            };
            reader.readAsDataURL(file);
          }
        }}
      >
        {isDragging && (
          <div style={{
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            background: 'rgba(10, 10, 15, 0.85)',
            zIndex: 100,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: '12px',
            pointerEvents: 'none',
            border: '2px dashed var(--color-primary)',
            backdropFilter: 'blur(8px)',
            WebkitBackdropFilter: 'blur(8px)'
          }}>
            <Upload size={48} style={{ color: 'var(--color-primary)', marginBottom: '16px' }} />
            <h3 style={{ color: 'white', marginBottom: '8px' }}>Drop Image Here</h3>
            <p style={{ color: 'var(--text-muted)', fontSize: '14px' }}>Upload to active {activeTab === 'front' ? 'Front' : activeTab === 'back' ? 'Back' : activeTab === 'sleeveLeft' ? 'Left Sleeve' : activeTab === 'sleeveRight' ? 'Right Sleeve' : 'A4'} panel graphic</p>
          </div>
        )}


        
        {/* Sleeve Style moved to PropertyBar — clean center canvas */}
        
        {/* Controls Bar: 2D Zoom Bar OR 3D Viewport Bar (Glassmorphism Capsule) */}
        <div style={{ 
          display: 'flex', 
          alignItems: 'center', 
          gap: '8px', 
          marginTop: '6px', 
          marginBottom: '6px', 
          background: 'rgba(255, 255, 255, 0.94)', 
          backdropFilter: 'blur(16px)', 
          WebkitBackdropFilter: 'blur(16px)',
          border: '1px solid #E2DED7', 
          borderRadius: '9999px', 
          padding: '4px 12px', 
          boxShadow: '0 4px 20px rgba(0, 0, 0, 0.08), 0 1px 3px rgba(0, 0, 0, 0.04)',
          zIndex: 20
        }}>
          {activeTab === 'threeD' ? (
            <>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', background: '#ECFDF5', padding: '4px 12px', borderRadius: '20px', border: '1px solid #A7F3D0' }}>
                <span className="w-2 h-2 bg-emerald-500 rounded-full animate-pulse" />
                <span style={{ fontSize: '11px', fontWeight: '700', color: '#047857', letterSpacing: '0.3px' }}>
                  3D REAL-TIME VIEWPORT ACTIVE
                </span>
              </div>
              <div style={{ width: '1px', height: '18px', background: '#E2DED7', margin: '0 2px' }} />

              {/* Sleeve Style Toggle (3D Mode) */}
              <div style={{ 
                display: 'inline-flex', 
                alignItems: 'center', 
                gap: '2px', 
                background: '#FAF8F5', 
                border: '1px solid #E2DED7', 
                borderRadius: '9999px', 
                padding: '2px 4px' 
              }}>
                <span style={{ fontSize: '10px', fontWeight: '800', color: '#92908A', padding: '0 6px', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                  Sleeve:
                </span>
                <button
                  type="button"
                  onClick={() => handleSleeveTypeChange('half')}
                  style={{
                    padding: '3px 10px',
                    fontSize: '11px',
                    fontWeight: '700',
                    borderRadius: '9999px',
                    border: previewSleeveType === 'half' ? '1px solid #E4572E' : '1px solid transparent',
                    cursor: 'pointer',
                    background: previewSleeveType === 'half' ? '#E4572E' : 'transparent',
                    color: previewSleeveType === 'half' ? '#FFFFFF' : '#4B5563',
                    boxShadow: previewSleeveType === 'half' ? '0 1px 3px rgba(228, 87, 46, 0.25)' : 'none',
                    transition: 'all 0.15s ease'
                  }}
                  title="Switch to Half Sleeve"
                >
                  Half Sleeve
                </button>
                <button
                  type="button"
                  onClick={() => handleSleeveTypeChange('full')}
                  style={{
                    padding: '3px 10px',
                    fontSize: '11px',
                    fontWeight: '700',
                    borderRadius: '9999px',
                    border: previewSleeveType === 'full' ? '1px solid #E4572E' : '1px solid transparent',
                    cursor: 'pointer',
                    background: previewSleeveType === 'full' ? '#E4572E' : 'transparent',
                    color: previewSleeveType === 'full' ? '#FFFFFF' : '#4B5563',
                    boxShadow: previewSleeveType === 'full' ? '0 1px 3px rgba(228, 87, 46, 0.25)' : 'none',
                    transition: 'all 0.15s ease'
                  }}
                  title="Switch to Full Sleeve"
                >
                  Full Sleeve
                </button>
              </div>

              <button 
                className="btn btn-primary"
                style={{ padding: '5px 14px', fontSize: '11px', display: 'flex', alignItems: 'center', gap: '5px', borderRadius: '9999px', fontWeight: 'bold' }}
                onClick={() => setActiveTab('dual')}
                title="Exit 3D View and Return to 2D Spread Layout"
              >
                ✕ Exit 3D View
              </button>
            </>
          ) : (
            <>
              <button 
                className="btn btn-secondary" 
                style={{ padding: '5px 10px', display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: '9999px', background: '#FAF8F5', border: '1px solid #E2DED7', color: '#374151' }}
                onClick={() => handleZoomChange(zoom - 0.25)}
                title="Zoom Out"
              >
                <ZoomOut size={13} />
              </button>
              <span style={{ fontSize: '12px', fontWeight: '800', minWidth: '45px', textAlign: 'center', color: '#171717' }}>
                {Math.round(zoom * 100)}%
              </span>
              <button 
                className="btn btn-secondary" 
                style={{ padding: '5px 10px', display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: '9999px', background: '#FAF8F5', border: '1px solid #E2DED7', color: '#374151' }}
                onClick={() => handleZoomChange(zoom + 0.25)}
                title="Zoom In"
              >
                <ZoomIn size={13} />
              </button>
              <button 
                className="btn btn-secondary" 
                style={{ padding: '5px 12px', fontSize: '11px', display: 'flex', alignItems: 'center', gap: '5px', color: '#E4572E', borderRadius: '9999px', background: '#FFF4F0', borderColor: '#F5C4B2', fontWeight: '700' }}
                onClick={handleFitToScreen}
                title="Fit Full View to Screen (Ctrl+0)"
              >
                <Maximize2 size={12} /> Fit View (Ctrl+0)
              </button>
              <button 
                className="btn btn-secondary"
                style={{ padding: '5px 12px', fontSize: '11px', display: 'flex', alignItems: 'center', gap: '6px', borderRadius: '9999px', background: '#ECFDF5', borderColor: '#A7F3D0', color: '#047857', fontWeight: '700' }}
                onClick={() => setActiveTab('threeD')}
                title="Enter 3D Jersey Preview"
              >
                <span className="w-1.5 h-1.5 bg-emerald-500 rounded-full animate-pulse" />
                3D View
              </button>

              {/* Divider */}
              <div style={{ width: '1px', height: '18px', background: '#E2DED7', margin: '0 2px' }} />

              {/* Sleeve Style Toggle (Half / Full) */}
              <div style={{ 
                display: 'inline-flex', 
                alignItems: 'center', 
                gap: '2px', 
                background: '#FAF8F5', 
                border: '1px solid #E2DED7', 
                borderRadius: '9999px', 
                padding: '2px 4px' 
              }}>
                <span style={{ fontSize: '10px', fontWeight: '800', color: '#92908A', padding: '0 6px', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                  Sleeve:
                </span>
                <button
                  type="button"
                  onClick={() => handleSleeveTypeChange('half')}
                  style={{
                    padding: '3px 10px',
                    fontSize: '11px',
                    fontWeight: '700',
                    borderRadius: '9999px',
                    border: previewSleeveType === 'half' ? '1px solid #E4572E' : '1px solid transparent',
                    cursor: 'pointer',
                    background: previewSleeveType === 'half' ? '#E4572E' : 'transparent',
                    color: previewSleeveType === 'half' ? '#FFFFFF' : '#4B5563',
                    boxShadow: previewSleeveType === 'half' ? '0 1px 3px rgba(228, 87, 46, 0.25)' : 'none',
                    transition: 'all 0.15s ease'
                  }}
                  title="Switch to Half Sleeve"
                >
                  Half Sleeve
                </button>
                <button
                  type="button"
                  onClick={() => handleSleeveTypeChange('full')}
                  style={{
                    padding: '3px 10px',
                    fontSize: '11px',
                    fontWeight: '700',
                    borderRadius: '9999px',
                    border: previewSleeveType === 'full' ? '1px solid #E4572E' : '1px solid transparent',
                    cursor: 'pointer',
                    background: previewSleeveType === 'full' ? '#E4572E' : 'transparent',
                    color: previewSleeveType === 'full' ? '#FFFFFF' : '#4B5563',
                    boxShadow: previewSleeveType === 'full' ? '0 1px 3px rgba(228, 87, 46, 0.25)' : 'none',
                    transition: 'all 0.15s ease'
                  }}
                  title="Switch to Full Sleeve"
                >
                  Full Sleeve
                </button>
              </div>

              {/* Name & Number Visibility Icon Toggles (Moved from top to bottom floating bar) */}
              {(activePanel.nameConfig || activePanel.numberConfig) && (
                <>
                  <div style={{ width: '1px', height: '18px', background: '#E2DED7', margin: '0 2px' }} />
                  <div style={{ 
                    display: 'inline-flex', 
                    alignItems: 'center', 
                    gap: '4px', 
                    background: '#FAF8F5', 
                    border: '1px solid #E2DED7', 
                    borderRadius: '9999px', 
                    padding: '2px 4px' 
                  }}>
                    <span style={{ fontSize: '10px', fontWeight: '800', color: '#92908A', padding: '0 4px', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                      Show:
                    </span>
                    {activePanel.nameConfig && (
                      <button
                        type="button"
                        onClick={() => updateActivePanel({ nameConfig: { ...activePanel.nameConfig, enabled: !activePanel.nameConfig?.enabled } })}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                          padding: '3px 8px',
                          borderRadius: '9999px',
                          fontSize: '11px',
                          fontWeight: '700',
                          border: activePanel.nameConfig?.enabled ? '1px solid #E4572E' : '1px solid transparent',
                          background: activePanel.nameConfig?.enabled ? '#E4572E' : 'transparent',
                          color: activePanel.nameConfig?.enabled ? '#FFFFFF' : '#9CA3AF',
                          cursor: 'pointer',
                          transition: 'all 0.15s ease'
                        }}
                        title={activePanel.nameConfig?.enabled ? "Click to Hide Player Name" : "Click to Show Player Name"}
                      >
                        {activePanel.nameConfig?.enabled ? <Eye size={12} /> : <EyeOff size={12} />}
                        Name
                      </button>
                    )}
                    {activePanel.numberConfig && (
                      <button
                        type="button"
                        onClick={() => updateActivePanel({ numberConfig: { ...activePanel.numberConfig, enabled: !activePanel.numberConfig?.enabled } })}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                          padding: '3px 8px',
                          borderRadius: '9999px',
                          fontSize: '11px',
                          fontWeight: '700',
                          border: activePanel.numberConfig?.enabled ? '1px solid #E4572E' : '1px solid transparent',
                          background: activePanel.numberConfig?.enabled ? '#E4572E' : 'transparent',
                          color: activePanel.numberConfig?.enabled ? '#FFFFFF' : '#9CA3AF',
                          cursor: 'pointer',
                          transition: 'all 0.15s ease'
                        }}
                        title={activePanel.numberConfig?.enabled ? "Click to Hide Player Number" : "Click to Show Player Number"}
                      >
                        {activePanel.numberConfig?.enabled ? <Eye size={12} /> : <EyeOff size={12} />}
                        Number
                      </button>
                    )}
                  </div>
                </>
              )}
            </>
          )}
        </div>


        {/* Global Invisible Image File Input for Double Click / Button Upload / Shortcuts */}
        <input 
          ref={fileInputRef} 
          type="file" 
          onChange={handleFileUpload} 
          onClick={(e) => { (e.target as HTMLInputElement).value = ''; }}
          accept="image/*" 
          style={{ display: 'none' }} 
          id="global-artwork-file-input" 
        />

        {/* Global Invisible Bulk ZIP File Input (Always mounted in DOM for Shortcuts & MenuBar) */}
        <input 
          ref={zipInputRef} 
          type="file" 
          accept=".zip" 
          id="zip-importer-input" 
          style={{ display: 'none' }} 
          onChange={handleZipImport} 
          onClick={(e) => { (e.target as HTMLInputElement).value = ''; }}
        />

        {/* 3D VIEWPORT: 100% Locked Container (Zero DOM zoom, Three.js OrbitControls only) */}
        {activeTab === 'threeD' ? (
          <div style={{ width: '100%', height: '100%', flex: 1, minHeight: 0, position: 'relative', overflow: 'hidden', padding: '8px', boxSizing: 'border-box' }}>
            <ThreeDPreview 
              ref={threeDRef}
              designConfig={designConfig} 
              renderPanelToCanvas={renderPanelToCanvas}
              previewSleeveType={previewSleeveType}
              prefTrigger={prefTrigger}
              zoom={1}
              bgColor={threeDBgColor}
              bgImageUrl={threeDBgImageUrl}
              bgHue={threeDBgHue}
              bgSaturation={threeDBgSaturation}
              bgBrightness={threeDBgBrightness}
              autoRotate={isAutoSpinning}
              placketMode={placketMode}
            />
          </div>
        ) : (
          <div 
            ref={scrollWrapperRef}
            onClickCapture={(e) => {
              if (activeTool === 'zoom') {
                e.preventDefault();
                e.stopPropagation();

                const wrapper = scrollWrapperRef.current;
                if (!wrapper) return;

                const rect = wrapper.getBoundingClientRect();
                const clickX = e.clientX - rect.left;
                const clickY = e.clientY - rect.top;

                const isZoomOut = e.altKey || e.shiftKey || altKeyPressed;
                const zoomFactor = isZoomOut ? (1 / 1.25) : 1.25;

                const newZoom = Math.min(4.0, Math.max(0.50, Math.round(zoom * zoomFactor * 100) / 100));
                if (newZoom === zoom) return;

                const worldX = (clickX - panOffset.x) / zoom;
                const worldY = (clickY - panOffset.y) / zoom;

                const newPanX = Math.round(clickX - worldX * newZoom);
                const newPanY = Math.round(clickY - worldY * newZoom);

                setZoom(newZoom);
                setPanOffset({ x: newPanX, y: newPanY });
              }
            }}
            onContextMenuCapture={(e) => {
              if (activeTool === 'zoom') {
                e.preventDefault();
                e.stopPropagation();

                const wrapper = scrollWrapperRef.current;
                if (!wrapper) return;

                const rect = wrapper.getBoundingClientRect();
                const clickX = e.clientX - rect.left;
                const clickY = e.clientY - rect.top;

                const zoomFactor = 1 / 1.25; // Right-click with zoom tool zooms out

                const newZoom = Math.min(4.0, Math.max(0.50, Math.round(zoom * zoomFactor * 100) / 100));
                if (newZoom === zoom) return;

                const worldX = (clickX - panOffset.x) / zoom;
                const worldY = (clickY - panOffset.y) / zoom;

                const newPanX = Math.round(clickX - worldX * newZoom);
                const newPanY = Math.round(clickY - worldY * newZoom);

                setZoom(newZoom);
                setPanOffset({ x: newPanX, y: newPanY });
              }
            }}
            style={{ 
              flexGrow: 1, 
              width: '100%', 
              height: '100%',
              overflow: 'hidden', 
              minHeight: 0,
              boxSizing: 'border-box',
              cursor: (spaceKeyPressed || activeTool === 'pan' || isPanning) 
                ? (isPanning ? 'grabbing' : 'grab') 
                : (activeTool === 'zoom' ? (altKeyPressed ? 'zoom-out' : 'zoom-in') : 'default'),
              userSelect: 'none',
              position: 'relative',
              touchAction: 'none'
            }}
            onWheel={(e) => {
              e.preventDefault();
              const wrapper = scrollWrapperRef.current;
              if (!wrapper) return;

              const rect = wrapper.getBoundingClientRect();
              // EXACT CENTER ZOOM AS REQUESTED:
              const centerX = rect.width / 2;
              const centerY = rect.height / 2;

              const zoomDelta = e.deltaY < 0 ? 1.12 : 1 / 1.12;
              // CLAMPED: Max Zoom Out is 50% (0.50), Zoom In up to 400% (4.0)
              const newZoom = Math.min(4.0, Math.max(0.50, Math.round(zoom * zoomDelta * 100) / 100));
              if (newZoom === zoom) return;

              const worldX = (centerX - panOffset.x) / zoom;
              const worldY = (centerY - panOffset.y) / zoom;

              const newPanX = Math.round(centerX - worldX * newZoom);
              const newPanY = Math.round(centerY - worldY * newZoom);

              setZoom(newZoom);
              setPanOffset({ x: newPanX, y: newPanY });
            }}
            onMouseDown={(e) => {
              if (activeTool === 'zoom') {
                return;
              }
              if (spaceKeyPressed || activeTool === 'pan' || e.button === 1 || (e.button === 0 && e.target === scrollWrapperRef.current)) {
                e.preventDefault();
                setIsPanning(true);
                panStartRef.current = {
                  startX: e.clientX,
                  startY: e.clientY,
                  initialPanX: panOffset.x,
                  initialPanY: panOffset.y
                };
              }
            }}
            onTouchStart={handleTouchStart}
            onTouchMove={handleTouchMove}
            onTouchEnd={handleTouchEnd}
          >
            {/* Transform Layer for Locked Panels */}
            <div 
              onDoubleClick={() => {
                if (!spaceKeyPressed) {
                  setArtboardFillModal({
                    isOpen: true,
                    panelKey: (activeTab === 'dual' ? dualActivePanel : activeTab) as any
                  });
                }
              }}
              onContextMenu={(e) => e.preventDefault()}
              title="Double left-click to open Popup Editor, double right-click to import image"
              style={{
                position: 'absolute',
                left: 0,
                top: 0,
                transform: `translate3d(${panOffset.x}px, ${panOffset.y}px, 0)`,
                willChange: 'transform',
                display: 'inline-flex',
                alignItems: 'flex-start',
                justifyContent: 'flex-start'
              }}
            >
              {activeTab === 'dual' ? (
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', width: '100%' }}>
                  {/* ── TOP: COLLAR ARTBOARD (18" × 4.5") ── */}
                  <div 
                    style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '8px', cursor: 'pointer', marginBottom: '22px' }}
                    onClick={(e) => {
                      setDualActivePanel('collar');
                      handleArtboardGestureClick(e, 'collar');
                    }}
                  >
                    <div 
                      className={`px-3.5 py-1.5 rounded-full text-[11px] font-bold transition-all flex items-center gap-1.5 ${
                        dualActivePanel === 'collar' 
                          ? 'bg-[#E4572E] text-white shadow-md shadow-orange-500/30 ring-2 ring-orange-400/40' 
                          : 'bg-white border border-[#D8D5CF] text-[#4B5563] shadow-sm hover:border-[#E4572E] hover:text-[#E4572E]'
                      }`}
                      title="Collar Panel (18&quot; × 4.5&quot;) • Double left-click to open editor, double right-click to import"
                    >
                      <span>COLLAR (18" × 4.5")</span>
                      {dualActivePanel === 'collar' && <span className="text-[10px] text-orange-200 font-semibold">• Active</span>}
                      
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setDualActivePanel('collar');
                          setArtboardFillModal({ isOpen: true, panelKey: 'collar' });
                        }}
                        className="ml-1 px-2 py-0.5 rounded text-[10px] font-bold bg-white/20 hover:bg-white/30 text-white transition-colors"
                        title="Open Collar Fill, Curved Arc & Stripe Editor"
                      >
                        Fill & Stripes
                      </button>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          const currentCurved = (designConfig.collar || defaultDesignConfig.collar)?.curved === true;
                          const cur = designConfig.collar || defaultDesignConfig.collar!;
                          undoableConfigChange({
                            ...designConfig,
                            collar: {
                              ...cur,
                              curved: !currentCurved
                            }
                          });
                        }}
                        className={`ml-1 px-2 py-0.5 rounded text-[10px] font-bold transition-all flex items-center gap-1 ${
                          (designConfig.collar || defaultDesignConfig.collar)?.curved === true
                            ? 'bg-blue-600 text-white shadow-sm hover:bg-blue-700'
                            : 'bg-black/10 hover:bg-black/20 text-[#4B5563]'
                        }`}
                        title="Toggle Curved Collar Arc (Curved vs Flat)"
                      >
                        <span className={`w-1.5 h-1.5 rounded-full ${(designConfig.collar || defaultDesignConfig.collar)?.curved === true ? 'bg-white' : 'bg-gray-400'}`} />
                        {(designConfig.collar || defaultDesignConfig.collar)?.curved === true ? 'Curved Arc: ON' : 'Curved Arc: OFF'}
                      </button>
                    </div>

                    <div style={{ position: 'relative', display: 'inline-block' }}>
                      <canvas 
                        ref={collarCanvasRef} 
                        onClick={(e) => handleArtboardGestureClick(e, 'collar')}
                        onMouseDown={(e) => handleCanvasMouseDown(e, 'collar')}
                        onMouseMove={(e) => handleCanvasMouseMove(e, 'collar')}
                        onMouseUp={handleCanvasMouseUp}
                        onMouseLeave={() => {
                          setCursorPos(null);
                          isDraggingTextRef.current = false;
                          hasMovedTextRef.current = false;
                        }}
                        onContextMenu={(e) => handleCanvasContextMenu(e, 'collar')}
                        onDoubleClick={(e) => handleCanvasDoubleClick(e, 'collar')}
                        title="Collar Panel (18&quot; × 4.5&quot;) - Double left-click to open Popup Editor, double right-click to import image"
                        style={{ 
                          borderRadius: '8px', 
                          border: dualActivePanel === 'collar' ? '2.5px solid #E4572E' : '1.5px solid #D8D5CF', 
                          boxShadow: dualActivePanel === 'collar' ? '0 8px 30px rgba(228, 87, 46, 0.25), 0 2px 8px rgba(0,0,0,0.06)' : '0 4px 16px rgba(0,0,0,0.06)',
                          cursor: effectiveCanvasCursor,
                          width: `${Math.round((collarSpreadWidth + (rulersEnabled ? Math.round(0.55 * scale) : 0)) * zoom)}px`,
                          height: `${Math.round((collarSpreadHeight + (rulersEnabled ? Math.round(0.55 * scale) : 0)) * zoom)}px`,
                          maxWidth: 'none',
                          maxHeight: 'none',
                          objectFit: 'fill',
                          display: 'block',
                          flexShrink: 0
                        }} 
                      />
                    </div>
                  </div>

                  {/* ── LOWER 4 PANELS ROW ── */}
                  <div style={{ display: 'flex', flexDirection: 'row', gap: '24px', alignItems: 'flex-start', justifyContent: 'center', flexWrap: 'nowrap', padding: '0 20px' }}>
                    {/* 1. LEFT SLEEVE CANVAS */}
                    <div 
                      style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '8px', cursor: 'pointer' }}
                      onClick={(e) => {
                        setDualActivePanel('sleeveLeft');
                        handleArtboardGestureClick(e, 'sleeveLeft');
                      }}
                    >
                    <div 
                      className={`px-3.5 py-1.5 rounded-full text-[11px] font-bold transition-all flex items-center gap-1.5 ${
                        dualActivePanel === 'sleeveLeft' 
                          ? 'bg-[#E4572E] text-white shadow-md shadow-orange-500/30 ring-2 ring-orange-400/40' 
                          : 'bg-white border border-[#D8D5CF] text-[#4B5563] shadow-sm hover:border-[#E4572E] hover:text-[#E4572E]'
                      }`}
                      title="Left Sleeve • Triple-click artboard to fill colors & gradients"
                    >
                      <span>LEFT SLEEVE ({sleeveSpreadPhysicalW}" × {sleeveSpreadPhysicalH}")</span>
                      {dualActivePanel === 'sleeveLeft' && <span className="text-[10px] text-orange-200 font-semibold">• Active</span>}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setDualActivePanel('sleeveLeft');
                          setArtboardFillModal({ isOpen: true, panelKey: 'sleeveLeft' });
                        }}
                        className="ml-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-white/20 hover:bg-white/30 text-white transition-colors"
                        title="Open Fill Colors, Gradients & Sleeve Stripe"
                      >
                        Fill
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          const currentEnabled = designConfig.trim?.sleeveStripe?.enabled === true;
                          updateTrimConfig('sleeveStripe', { enabled: !currentEnabled });
                        }}
                        className={`ml-1 px-2 py-0.5 rounded text-[10px] font-bold transition-all flex items-center gap-1 ${
                          designConfig.trim?.sleeveStripe?.enabled === true
                            ? 'bg-emerald-500/90 text-white shadow-sm hover:bg-emerald-600'
                            : 'bg-black/10 hover:bg-black/20 text-[#4B5563]'
                        }`}
                        title="Toggle 2.3-inch Sleeve Bottom Stripe (Default: OFF)"
                      >
                        <span className={`w-1.5 h-1.5 rounded-full ${designConfig.trim?.sleeveStripe?.enabled === true ? 'bg-white' : 'bg-gray-400'}`} />
                        {designConfig.trim?.sleeveStripe?.enabled === true ? 'Stripe ON' : 'Stripe OFF'}
                      </button>
                    </div>

                    <div style={{ position: 'relative', display: 'inline-block' }}>
                      <canvas 
                        ref={leftSleeveCanvasRef} 
                        onClick={(e) => handleArtboardGestureClick(e, 'sleeveLeft')}
                        onMouseDown={(e) => handleCanvasMouseDown(e, 'sleeveLeft')}
                        onMouseMove={(e) => handleCanvasMouseMove(e, 'sleeveLeft')}
                        onMouseUp={handleCanvasMouseUp}
                        onMouseLeave={() => {
                          setCursorPos(null);
                          isDraggingTextRef.current = false;
                          hasMovedTextRef.current = false;
                        }}
                        onContextMenu={(e) => handleCanvasContextMenu(e, 'sleeveLeft')}
                        onDoubleClick={(e) => handleCanvasDoubleClick(e, 'sleeveLeft')}
                        title="Left Sleeve - Double left-click to open Popup Editor, double right-click to import image"
                        style={{ 
                          borderRadius: '8px', 
                          border: dualActivePanel === 'sleeveLeft' ? '2.5px solid #E4572E' : '1.5px solid #D8D5CF', 
                          boxShadow: dualActivePanel === 'sleeveLeft' ? '0 8px 30px rgba(228, 87, 46, 0.25), 0 2px 8px rgba(0,0,0,0.06)' : '0 4px 16px rgba(0,0,0,0.06)',
                          cursor: effectiveCanvasCursor,
                          width: `${Math.round((sleeveSpreadWidth + (rulersEnabled ? Math.round(0.55 * scale) : 0)) * zoom)}px`,
                          height: `${Math.round((sleeveSpreadHeight + (rulersEnabled ? Math.round(0.55 * scale) : 0)) * zoom)}px`,
                          maxWidth: 'none',
                          maxHeight: 'none',
                          objectFit: 'fill',
                          flexShrink: 0
                        }} 
                      />
                    </div>
                  </div>

                  {/* 2. FRONT PANEL CANVAS */}
                  <div 
                    style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '8px', cursor: (spaceKeyPressed || isPanning) ? 'inherit' : 'pointer' }}
                    onClick={(e) => {
                      if (!spaceKeyPressed) {
                        setDualActivePanel('front');
                        handleArtboardGestureClick(e, 'front');
                      }
                    }}
                  >
                    <div 
                      className={`px-3.5 py-1.5 rounded-full text-[11px] font-bold transition-all flex items-center gap-1.5 ${
                        dualActivePanel === 'front' 
                          ? 'bg-[#E4572E] text-white shadow-md shadow-orange-500/30 ring-2 ring-orange-400/40' 
                          : 'bg-white border border-[#D8D5CF] text-[#4B5563] shadow-sm hover:border-[#E4572E] hover:text-[#E4572E]'
                      }`}
                      title="Front Panel • Triple-click artboard to fill colors & gradients"
                    >
                      <span>FRONT PANEL ({designConfig.front.customWidth || 22}" × {designConfig.front.customHeight || 30}")</span>
                      {dualActivePanel === 'front' && <span className="text-[10px] text-orange-200 font-semibold">• Active</span>}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setDualActivePanel('front');
                          setArtboardFillModal({ isOpen: true, panelKey: 'front' });
                        }}
                        className="ml-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-white/20 hover:bg-white/30 text-white transition-colors"
                        title="Open Fill Colors & Gradients"
                      >
                        Fill
                      </button>
                    </div>

                    <div style={{ position: 'relative', display: 'inline-block' }}>
                      <canvas 
                        ref={frontCanvasRef} 
                        onClick={(e) => handleArtboardGestureClick(e, 'front')}
                        onMouseDown={(e) => handleCanvasMouseDown(e, 'front')}
                        onMouseMove={(e) => handleCanvasMouseMove(e, 'front')}
                        onMouseUp={handleCanvasMouseUp}
                        onMouseLeave={() => {
                          setCursorPos(null);
                          isDraggingTextRef.current = false;
                          hasMovedTextRef.current = false;
                        }}
                        onContextMenu={(e) => handleCanvasContextMenu(e, 'front')}
                        onDoubleClick={(e) => handleCanvasDoubleClick(e, 'front')}
                        title="Front Panel - Double left-click to open Popup Editor, double right-click to import image"
                        style={{ 
                          borderRadius: '8px', 
                          border: dualActivePanel === 'front' ? '2.5px solid #E4572E' : '1.5px solid #D8D5CF', 
                          boxShadow: dualActivePanel === 'front' ? '0 8px 30px rgba(228, 87, 46, 0.25), 0 2px 8px rgba(0,0,0,0.06)' : '0 4px 16px rgba(0,0,0,0.06)',
                          cursor: effectiveCanvasCursor,
                          width: `${Math.round((width + (rulersEnabled ? Math.round(0.55 * scale) : 0)) * zoom)}px`,
                          height: `${Math.round((height + (rulersEnabled ? Math.round(0.55 * scale) : 0)) * zoom)}px`,
                          maxWidth: 'none',
                          maxHeight: 'none',
                          objectFit: 'fill',
                          flexShrink: 0
                        }} 
                      />
                    </div>
                  </div>

                  {/* 3. BACK PANEL CANVAS */}
                  <div 
                    style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '8px', cursor: (spaceKeyPressed || isPanning) ? 'inherit' : 'pointer' }}
                    onClick={(e) => {
                      if (!spaceKeyPressed) {
                        setDualActivePanel('back');
                        handleArtboardGestureClick(e, 'back');
                      }
                    }}
                  >
                    <div 
                      className={`px-3.5 py-1.5 rounded-full text-[11px] font-bold transition-all flex items-center gap-1.5 ${
                        dualActivePanel === 'back' 
                          ? 'bg-[#E4572E] text-white shadow-md shadow-orange-500/30 ring-2 ring-orange-400/40' 
                          : 'bg-white border border-[#D8D5CF] text-[#4B5563] shadow-sm hover:border-[#E4572E] hover:text-[#E4572E]'
                      }`}
                      title="Back Panel • Double left-click to open editor, double right-click to import"
                    >
                      <span>BACK PANEL ({designConfig.back.customWidth || 22}" × {designConfig.back.customHeight || 30}")</span>
                      {dualActivePanel === 'back' && <span className="text-[10px] text-orange-200 font-semibold">• Active</span>}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setDualActivePanel('back');
                          setArtboardFillModal({ isOpen: true, panelKey: 'back' });
                        }}
                        className="ml-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-white/20 hover:bg-white/30 text-white transition-colors"
                        title="Open Fill Colors & Gradients"
                      >
                        Fill
                      </button>
                    </div>

                    <div style={{ position: 'relative', display: 'inline-block' }}>
                      <canvas 
                        ref={backCanvasRef} 
                        onClick={(e) => handleArtboardGestureClick(e, 'back')}
                        onMouseDown={(e) => handleCanvasMouseDown(e, 'back')}
                        onMouseMove={(e) => handleCanvasMouseMove(e, 'back')}
                        onMouseUp={handleCanvasMouseUp}
                        onMouseLeave={() => {
                          setCursorPos(null);
                          isDraggingTextRef.current = false;
                          hasMovedTextRef.current = false;
                        }}
                        onContextMenu={(e) => handleCanvasContextMenu(e, 'back')}
                        onDoubleClick={(e) => handleCanvasDoubleClick(e, 'back')}
                        title="Back Panel - Double left-click to open Popup Editor, double right-click to import image"
                        style={{ 
                          borderRadius: '8px', 
                          border: dualActivePanel === 'back' ? '2.5px solid #E4572E' : '1.5px solid #D8D5CF', 
                          boxShadow: dualActivePanel === 'back' ? '0 8px 30px rgba(228, 87, 46, 0.25), 0 2px 8px rgba(0,0,0,0.06)' : '0 4px 16px rgba(0,0,0,0.06)',
                          cursor: effectiveCanvasCursor,
                          width: `${Math.round((width + (rulersEnabled ? Math.round(0.55 * scale) : 0)) * zoom)}px`,
                          height: `${Math.round((height + (rulersEnabled ? Math.round(0.55 * scale) : 0)) * zoom)}px`,
                          maxWidth: 'none',
                          maxHeight: 'none',
                          objectFit: 'fill',
                          flexShrink: 0
                        }} 
                      />
                    </div>
                  </div>

                  {/* 4. RIGHT SLEEVE CANVAS */}
                  <div 
                    style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '8px', cursor: (spaceKeyPressed || isPanning) ? 'inherit' : 'pointer' }}
                    onClick={(e) => {
                      if (!spaceKeyPressed) {
                        setDualActivePanel('sleeveRight');
                        handleArtboardGestureClick(e, 'sleeveRight');
                      }
                    }}
                  >
                    <div 
                      className={`px-3.5 py-1.5 rounded-full text-[11px] font-bold transition-all flex items-center gap-1.5 ${
                        dualActivePanel === 'sleeveRight' 
                          ? 'bg-[#E4572E] text-white shadow-md shadow-orange-500/30 ring-2 ring-orange-400/40' 
                          : 'bg-white border border-[#D8D5CF] text-[#4B5563] shadow-sm hover:border-[#E4572E] hover:text-[#E4572E]'
                      }`}
                      title="Right Sleeve • Double left-click to open editor, double right-click to import"
                    >
                      <span>RIGHT SLEEVE ({sleeveSpreadPhysicalW}" × {sleeveSpreadPhysicalH}")</span>
                      {dualActivePanel === 'sleeveRight' && <span className="text-[10px] text-orange-200 font-semibold">• Active</span>}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setDualActivePanel('sleeveRight');
                          setArtboardFillModal({ isOpen: true, panelKey: 'sleeveRight' });
                        }}
                        className="ml-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-white/20 hover:bg-white/30 text-white transition-colors"
                        title="Open Fill Colors, Gradients & Sleeve Stripe"
                      >
                        Fill
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          const currentEnabled = designConfig.trim?.sleeveStripe?.enabled === true;
                          updateTrimConfig('sleeveStripe', { enabled: !currentEnabled });
                        }}
                        className={`ml-1 px-2 py-0.5 rounded text-[10px] font-bold transition-all flex items-center gap-1 ${
                          designConfig.trim?.sleeveStripe?.enabled === true
                            ? 'bg-emerald-500/90 text-white shadow-sm hover:bg-emerald-600'
                            : 'bg-black/10 hover:bg-black/20 text-[#4B5563]'
                        }`}
                        title="Toggle 2.3-inch Sleeve Bottom Stripe (Default: OFF)"
                      >
                        <span className={`w-1.5 h-1.5 rounded-full ${designConfig.trim?.sleeveStripe?.enabled === true ? 'bg-white' : 'bg-gray-400'}`} />
                        {designConfig.trim?.sleeveStripe?.enabled === true ? 'Stripe ON' : 'Stripe OFF'}
                      </button>
                    </div>

                    <div style={{ position: 'relative', display: 'inline-block' }}>
                      <canvas 
                        ref={rightSleeveCanvasRef} 
                        onClick={(e) => handleArtboardGestureClick(e, 'sleeveRight')}
                        onMouseDown={(e) => handleCanvasMouseDown(e, 'sleeveRight')}
                        onMouseMove={(e) => handleCanvasMouseMove(e, 'sleeveRight')}
                        onMouseUp={handleCanvasMouseUp}
                        onMouseLeave={() => {
                          setCursorPos(null);
                          isDraggingTextRef.current = false;
                          hasMovedTextRef.current = false;
                        }}
                        onContextMenu={(e) => handleCanvasContextMenu(e, 'sleeveRight')}
                        onDoubleClick={(e) => handleCanvasDoubleClick(e, 'sleeveRight')}
                        title="Right Sleeve - Double left-click to open Popup Editor, double right-click to import image"
                        style={{ 
                          borderRadius: '8px', 
                          border: dualActivePanel === 'sleeveRight' ? '2.5px solid #E4572E' : '1.5px solid #D8D5CF', 
                          boxShadow: dualActivePanel === 'sleeveRight' ? '0 8px 30px rgba(228, 87, 46, 0.25), 0 2px 8px rgba(0,0,0,0.06)' : '0 4px 16px rgba(0,0,0,0.06)',
                          cursor: effectiveCanvasCursor,
                          width: `${Math.round((sleeveSpreadWidth + (rulersEnabled ? Math.round(0.55 * scale) : 0)) * zoom)}px`,
                          height: `${Math.round((sleeveSpreadHeight + (rulersEnabled ? Math.round(0.55 * scale) : 0)) * zoom)}px`,
                          maxWidth: 'none',
                          maxHeight: 'none',
                          objectFit: 'fill',
                          flexShrink: 0
                        }} 
                      />
                    </div>
                  </div>

                  {/* 5. A4 SIZE BACK PRINT CANVAS (10" × 11") */}
                  <div 
                    style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '8px', cursor: (spaceKeyPressed || isPanning) ? 'inherit' : 'pointer' }}
                    onClick={(e) => {
                      if (!spaceKeyPressed) {
                        setDualActivePanel('a4Print');
                        handleArtboardGestureClick(e, 'a4Print');
                      }
                    }}
                  >
                    <div 
                      className={`px-3.5 py-1.5 rounded-full text-[11px] font-bold transition-all flex items-center gap-1.5 ${
                        dualActivePanel === 'a4Print' 
                          ? 'bg-[#E4572E] text-white shadow-md shadow-orange-500/30 ring-2 ring-orange-400/40' 
                          : 'bg-white border border-[#D8D5CF] text-[#4B5563] shadow-sm hover:border-[#E4572E] hover:text-[#E4572E]'
                      }`}
                      title="A4 Size Back Print (10&quot; × 11&quot;) • Click to upload artwork & edit positions"
                    >
                      <span>A4 SIZE BACK (10" × 11")</span>
                      {dualActivePanel === 'a4Print' && <span className="text-[10px] text-orange-200 font-semibold">• Active</span>}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setDualActivePanel('a4Print');
                          setTimeout(() => fileInputRef.current?.click(), 0);
                        }}
                        className="ml-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-black/10 hover:bg-black/20 transition-colors"
                        title="Upload A4 Size Back Artwork (PNG/JPG)"
                      >
                        Upload
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setDualActivePanel('a4Print');
                          setArtboardFillModal({ isOpen: true, panelKey: 'a4Print' });
                        }}
                        className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-white/20 hover:bg-white/30 transition-colors"
                        title="Open Fill Colors & Gradients"
                      >
                        Fill
                      </button>
                    </div>

                    <div style={{ position: 'relative', display: 'inline-block' }}>
                      <canvas 
                        ref={a4CanvasRef} 
                        onClick={(e) => handleArtboardGestureClick(e, 'a4Print')}
                        onMouseDown={(e) => handleCanvasMouseDown(e, 'a4Print')}
                        onMouseMove={(e) => handleCanvasMouseMove(e, 'a4Print')}
                        onMouseUp={handleCanvasMouseUp}
                        onMouseLeave={() => {
                          setCursorPos(null);
                          isDraggingTextRef.current = false;
                          hasMovedTextRef.current = false;
                        }}
                        onContextMenu={(e) => handleCanvasContextMenu(e, 'a4Print')}
                        onDoubleClick={(e) => handleCanvasDoubleClick(e, 'a4Print')}
                        title="A4 Size Back (10&quot; × 11&quot;) - Double left-click for Popup Editor, double right-click to upload artwork"
                        style={{ 
                          borderRadius: '8px', 
                          border: dualActivePanel === 'a4Print' ? '2.5px solid #E4572E' : '1.5px solid #D8D5CF', 
                          boxShadow: dualActivePanel === 'a4Print' ? '0 8px 30px rgba(228, 87, 46, 0.25), 0 2px 8px rgba(0,0,0,0.06)' : '0 4px 16px rgba(0,0,0,0.06)',
                          cursor: effectiveCanvasCursor,
                          width: `${Math.round((a4SpreadWidth + (rulersEnabled ? Math.round(0.55 * scale) : 0)) * zoom)}px`,
                          height: `${Math.round((a4SpreadHeight + (rulersEnabled ? Math.round(0.55 * scale) : 0)) * zoom)}px`,
                          maxWidth: 'none',
                          maxHeight: 'none',
                          objectFit: 'fill',
                          flexShrink: 0
                        }} 
                      />
                    </div>
                  </div>
                </div>
              </div>
              ) : (
                <div style={{ position: 'relative', display: 'inline-block' }}>
                  {/* Double click helper badge */}
                  <div 
                    className="absolute -top-9 left-1/2 -translate-x-1/2 z-20 pointer-events-none px-3.5 py-1 rounded-full bg-white/95 border border-[#E8E4DE] text-[#E4572E] text-[11px] font-bold shadow-md backdrop-blur-md flex items-center gap-2 whitespace-nowrap cursor-pointer hover:border-[#E4572E]"
                    style={{ pointerEvents: 'auto' }}
                  >
                    <span>
                      Double Left-Click: Popup Editor • Double Right-Click: Upload Image
                    </span>
                    <span className="text-[#D8D5CF]">•</span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setArtboardFillModal({ isOpen: true, panelKey: (activeTab === 'dual' ? dualActivePanel : activeTab) as any });
                      }}
                      className="px-2 py-0.5 rounded bg-orange-500 text-white text-[10px] font-bold hover:bg-orange-600 transition-colors"
                      title="Open popup editor for colors, gradients & presets"
                    >
                      Popup Editor
                    </button>
                  </div>

                  <canvas 
                    ref={canvasRef} 
                    onClick={(e) => handleArtboardGestureClick(e, activeTab === 'dual' ? dualActivePanel : activeTab)}
                    onMouseDown={handleCanvasMouseDown}
                    onMouseMove={handleCanvasMouseMove}
                    onMouseUp={handleCanvasMouseUp}
                    onMouseLeave={() => {
                      setCursorPos(null);
                      isDraggingTextRef.current = false;
                      hasMovedTextRef.current = false;
                    }}
                    onContextMenu={handleCanvasContextMenu}
                    onDoubleClick={(e) => handleCanvasDoubleClick(e)}
                    title="Double left-click to open Popup Editor, double right-click to import image"
                    style={{ 
                      borderRadius: '8px', 
                      border: '2px solid rgba(0, 240, 255, 0.5)', 
                      boxShadow: '0 0 50px rgba(0,0,0,0.95)',
                      cursor: effectiveCanvasCursor,
                      width: `${Math.round((width + (rulersEnabled ? Math.round(0.55 * scale) : 0)) * zoom)}px`,
                      height: `${Math.round((height + (rulersEnabled ? Math.round(0.55 * scale) : 0)) * zoom)}px`,
                      maxWidth: 'none',
                      maxHeight: 'none',
                      objectFit: 'fill',
                      flexShrink: 0
                    }} 
                  />
                </div>
              )}
            </div>
          </div>
        )}

        {/* Floating live guideline coordinate tooltip */}
        {draggingGuide && (
          <div style={{
            position: 'fixed',
            left: mouseClientPos.x + 14,
            top: mouseClientPos.y + 14,
            zIndex: 99999,
            pointerEvents: 'none',
            background: draggingGuide.isDeleting ? 'rgba(239, 68, 68, 0.95)' : 'rgba(15, 23, 42, 0.95)',
            color: '#ffffff',
            border: draggingGuide.isDeleting ? '1px solid #f87171' : '1px solid #00F0FF',
            borderRadius: '4px',
            padding: '3px 8px',
            fontSize: '11px',
            fontFamily: 'Inter, system-ui, sans-serif',
            fontWeight: 600,
            boxShadow: '0 4px 14px rgba(0,0,0,0.5)',
            display: 'flex',
            alignItems: 'center',
            gap: '6px'
          }}>
            {draggingGuide.isDeleting ? (
              <>
                <span style={{ fontSize: '13px' }}>🗑</span>
                <span>Release on ruler to delete</span>
              </>
            ) : (
              <>
                <span style={{ color: '#00F0FF' }}>
                  {draggingGuide.type === 'horizontal' ? 'Y:' : 'X:'}
                </span>
                <span>
                  {(() => {
                    const uCfg = RULER_UNITS[rulerUnit] || RULER_UNITS['in'];
                    const valInUnit = uCfg.fromInches(draggingGuide.currentValInches);
                    return uCfg.format(valInUnit, uCfg.defaultDecimals);
                  })()}
                </span>
              </>
            )}
          </div>
        )}
        
        {/* Mock inputs for testing positions (visible in 2D layout - Matched to main theme) */}
        {activeTab !== 'threeD' && (
        <div style={{ 
          display: 'flex', 
          gap: '8px', 
          width: '100%', 
          maxWidth: '360px', 
          marginTop: '6px',
          marginBottom: '4px',
          background: 'rgba(255, 255, 255, 0.94)',
          backdropFilter: 'blur(16px)',
          WebkitBackdropFilter: 'blur(16px)',
          border: '1px solid #E2DED7',
          borderRadius: '9999px',
          padding: '4px 8px',
          boxShadow: '0 4px 20px rgba(0, 0, 0, 0.06), 0 1px 3px rgba(0, 0, 0, 0.03)',
          alignItems: 'center'
        }}>
          <div style={{ flex: 1, position: 'relative' }}>
            <input 
              type="text" 
              className="form-input" 
              placeholder="Preview Name" 
              value={previewName} 
              onChange={(e) => setPreviewName(e.target.value)} 
              title="Change the preview player name overlay" 
              style={{
                width: '100%',
                background: '#FAF8F5',
                border: '1px solid #E2DED7',
                borderRadius: '9999px',
                padding: '5px 12px',
                fontSize: '12px',
                fontWeight: '700',
                color: '#1F2937',
                outline: 'none',
                boxShadow: 'inset 0 1px 2px rgba(0,0,0,0.04)',
                boxSizing: 'border-box',
                letterSpacing: '0.02em'
              }}
            />
          </div>
          <div style={{ width: '75px', position: 'relative' }}>
            <input 
              type="text" 
              className="form-input" 
              placeholder="#" 
              value={previewNumber} 
              onChange={(e) => setPreviewNumber(e.target.value)} 
              title="Change the preview player number overlay"
              style={{
                width: '100%',
                background: '#FFF4F0',
                border: '1px solid #F5C4B2',
                borderRadius: '9999px',
                padding: '5px 8px',
                fontSize: '12px',
                fontWeight: '800',
                color: '#E4572E',
                textAlign: 'center',
                outline: 'none',
                boxShadow: 'inset 0 1px 2px rgba(228,87,46,0.06)',
                boxSizing: 'border-box'
              }}
            />
          </div>
        </div>
        )}
      </div>
      </div>

      {/* CorelDRAW Right Docker Panel (Strict Single Vertical Column) */}
      <div 
        className="cd-docker-panel" 
        style={{ 
          display: 'flex', 
          flexDirection: 'column', 
          width: '360px', 
          background: '#FAF8F5',
          borderLeft: '1px solid #E2DED7',
          boxShadow: '-2px 0 16px rgba(0, 0, 0, 0.03)',
          minWidth: '360px', 
          maxWidth: '360px', 
          flexShrink: 0, 
          height: '100%', 
          overflowY: 'auto', 
          padding: '12px', 
          paddingBottom: '120px',
          gap: '12px',
          boxSizing: 'border-box'
        }}
      >
        {activeTab === 'threeD' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            {/* Header Badge */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', background: '#ECFDF5', padding: '10px 14px', borderRadius: '10px', border: '1px solid #A7F3D0' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span className="w-2.5 h-2.5 bg-emerald-500 rounded-full animate-pulse" />
                <span style={{ fontSize: '12px', fontWeight: '800', color: '#047857', letterSpacing: '0.4px' }}>
                  3D STUDIO ACTIVE
                </span>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('dual')}
                className="btn btn-secondary"
                style={{ padding: '3px 8px', fontSize: '10px', fontWeight: '700' }}
              >
                ✕ Exit 3D
              </button>
            </div>

            {/* Card 1: 3D Camera Views */}
            <div className="glass-card" style={{ padding: '10px 12px', background: '#FFFFFF', border: '1px solid #E8E4DE', borderRadius: '8px', boxShadow: '0 1px 4px rgba(0,0,0,0.03)' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <Maximize2 size={15} style={{ color: '#E4572E' }} />
                  <h3 style={{ fontSize: '12px', fontWeight: '800', color: '#1F2937', margin: 0 }}>Camera Views</h3>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                  <button
                    type="button"
                    onClick={() => setIsAutoSpinning(prev => !prev)}
                    className="btn btn-secondary"
                    style={{ 
                      padding: '2px 7px', 
                      fontSize: '10px', 
                      display: 'flex', 
                      alignItems: 'center', 
                      gap: '4px', 
                      height: '22px',
                      background: isAutoSpinning ? '#FFF7ED' : '#FAF8F5',
                      color: isAutoSpinning ? '#EA580C' : '#4B5563',
                      border: isAutoSpinning ? '1px solid #EA580C' : '1px solid #D1D5DB',
                      fontWeight: isAutoSpinning ? '800' : '600'
                    }}
                    title="Toggle 360° Continuous Turntable Movement"
                  >
                    <RefreshCw size={11} className={isAutoSpinning ? 'animate-spin' : ''} /> {isAutoSpinning ? 'Spinning' : '360° Spin'}
                  </button>
                  <button
                    type="button"
                    onClick={() => threeDRef.current?.resetCamera()}
                    className="btn btn-secondary"
                    style={{ padding: '2px 8px', fontSize: '10px', display: 'flex', alignItems: 'center', gap: '4px', height: '22px' }}
                    title="Reset Camera Orientation & Zoom"
                  >
                    <RotateCcw size={11} /> Reset
                  </button>
                </div>
              </div>

              {/* Quick Camera Angle Icon Buttons */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: '4px' }}>
                <button
                  type="button"
                  onClick={() => threeDRef.current?.setCameraAngle('front')}
                  className="btn btn-secondary"
                  style={{ padding: '6px 2px', fontSize: '10px', fontWeight: '700', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '3px', background: '#FAF8F5' }}
                  title="Front View (0°)"
                >
                  <Eye size={13} style={{ color: '#E4572E' }} />
                  <span>Front</span>
                </button>
                <button
                  type="button"
                  onClick={() => threeDRef.current?.setCameraAngle('back')}
                  className="btn btn-secondary"
                  style={{ padding: '6px 2px', fontSize: '10px', fontWeight: '700', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '3px', background: '#FAF8F5' }}
                  title="Back View (180°)"
                >
                  <RotateCcw size={13} style={{ color: '#4B5563' }} />
                  <span>Back</span>
                </button>
                <button
                  type="button"
                  onClick={() => threeDRef.current?.setCameraAngle('left')}
                  className="btn btn-secondary"
                  style={{ padding: '6px 2px', fontSize: '10px', fontWeight: '700', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '3px', background: '#FAF8F5' }}
                  title="Left 3/4 (-45°)"
                >
                  <ArrowLeft size={13} style={{ color: '#4B5563' }} />
                  <span>Left</span>
                </button>
                <button
                  type="button"
                  onClick={() => threeDRef.current?.setCameraAngle('right')}
                  className="btn btn-secondary"
                  style={{ padding: '6px 2px', fontSize: '10px', fontWeight: '700', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '3px', background: '#FAF8F5' }}
                  title="Right 3/4 (+45°)"
                >
                  <ArrowRight size={13} style={{ color: '#4B5563' }} />
                  <span>Right</span>
                </button>
                <button
                  type="button"
                  onClick={() => threeDRef.current?.setCameraAngle('up')}
                  className="btn btn-secondary"
                  style={{ padding: '6px 2px', fontSize: '10px', fontWeight: '700', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '3px', background: '#FAF8F5' }}
                  title="Top Elevated View"
                >
                  <ArrowUp size={13} style={{ color: '#E4572E' }} />
                  <span>Top</span>
                </button>
              </div>
            </div>

            {/* Card 2: Collar & Customization */}
            <div className="glass-card" style={{ padding: '10px 12px', background: '#FFFFFF', border: '1px solid #E8E4DE', borderRadius: '8px', boxShadow: '0 1px 4px rgba(0,0,0,0.03)' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <Shirt size={15} style={{ color: '#E4572E' }} />
                  <span style={{ fontSize: '12px', fontWeight: '800', color: '#1F2937' }}>Customization</span>
                </span>
              </div>

              {/* 4 Category Selector Buttons: Collar, Sleeve Stripe, Button, Placket */}
              <div style={{ display: 'flex', gap: '3px', marginBottom: '10px', background: '#F1F5F9', padding: '3px', borderRadius: '6px' }}>
                {[
                  { id: 'collar', label: 'Collar' },
                  { id: 'sleeveStripe', label: 'Sleeve Stripe' },
                  { id: 'button', label: 'Button' },
                  { id: 'placket', label: 'Placket' }
                ].map((tab) => {
                  const isActive = trimActiveTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setTrimActiveTab(tab.id as any)}
                      style={{
                        flex: 1,
                        padding: '5px 2px',
                        fontSize: '10.5px',
                        fontWeight: isActive ? '800' : '600',
                        borderRadius: '5px',
                        border: 'none',
                        background: isActive ? '#FFFFFF' : 'transparent',
                        color: isActive ? '#E4572E' : '#4B5563',
                        boxShadow: isActive ? '0 1px 3px rgba(0,0,0,0.1)' : 'none',
                        cursor: 'pointer',
                        transition: 'all 0.15s ease'
                      }}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              {/* 1. COLLAR TAB */}
              {trimActiveTab === 'collar' && (
                <div>
                  {/* Auto-Analyse Design & Fill Collar Button */}
                  <button
                    type="button"
                    onClick={handleAutoAnalyzeColors}
                    className="btn w-full"
                    style={{
                      width: '100%',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '6px',
                      padding: '7px 10px',
                      background: 'linear-gradient(135deg, #E4572E 0%, #EA580C 100%)',
                      color: '#FFFFFF',
                      borderRadius: '6px',
                      border: 'none',
                      fontWeight: '700',
                      fontSize: '11px',
                      boxShadow: '0 2px 6px rgba(228, 87, 46, 0.2)',
                      cursor: 'pointer',
                      marginBottom: '8px'
                    }}
                  >
                    <Sparkles size={13} /> Auto-Analyse & Fill Collar
                  </button>

                  {/* Detected Palette Swatches */}
                  {extractedPalette.length > 0 && (
                    <div style={{ marginBottom: '8px', background: '#F8FAFC', padding: '6px 8px', borderRadius: '6px', border: '1px solid #E2E8F0' }}>
                      <div style={{ fontSize: '10px', fontWeight: '700', color: '#475569', marginBottom: '4px' }}>
                        Palette (click for Collar):
                      </div>
                      <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                        {extractedPalette.map((col, idx) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => handleApplyPaletteColorToCollar(col)}
                            title={`Collar: ${col}`}
                            style={{
                              width: '22px',
                              height: '22px',
                              borderRadius: '4px',
                              background: col,
                              border: (designConfig.trim?.collar.color === col) ? '2px solid #E4572E' : '1px solid rgba(0,0,0,0.15)',
                              cursor: 'pointer',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center'
                            }}
                          >
                            {(designConfig.trim?.collar.color === col) && <Check size={11} color={isLightColor(col) ? '#000000' : '#ffffff'} />}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Section: Collar & Rib */}
                  <div style={{ background: '#F9FAFB', padding: '6px 8px', borderRadius: '6px', border: '1px solid #E5E7EB' }}>
                    <h4 style={{ fontSize: '11px', fontWeight: '700', color: '#374151', marginBottom: '4px' }}>Collar & Rib Color</h4>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <div style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
                        <input 
                          type="color" 
                          value={designConfig.trim?.collar.color || designConfig.front.generatedColor1} 
                          onChange={(e) => updateTrimConfig('collar', { color: e.target.value })}
                          style={{ border: 'none', background: 'none', width: '28px', height: '28px', cursor: 'pointer', padding: 0 }}
                        />
                        <input 
                          type="text" 
                          className="form-input" 
                          value={(designConfig.trim?.collar.color || designConfig.front.generatedColor1).toUpperCase()}
                          onChange={(e) => updateTrimConfig('collar', { color: e.target.value })}
                          style={{ padding: '3px 6px', fontSize: '11px', width: '70px', borderRadius: '5px' }}
                        />
                      </div>
                      <div style={{ flex: 1 }}>
                        {(designConfig.trim?.collar.uploadedUrl || designConfig.collar?.uploadedFileUrl) ? (
                          <div style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
                            <span style={{ fontSize: '10px', color: '#10b981', fontWeight: '600' }}>Pattern</span>
                            <button 
                              type="button"
                              className="btn btn-secondary" 
                              style={{ padding: '2px 6px', fontSize: '10px' }}
                              onClick={() => {
                                const currentCollar = designConfig.collar || defaultDesignConfig.collar!;
                                const currentTrim = designConfig.trim || {
                                  collar: { color: designConfig.front.generatedColor1, uploadedUrl: null },
                                  placket: { color: designConfig.front.generatedColor1, uploadedUrl: null },
                                  sleeveStripe: { enabled: false, color: designConfig.front.generatedColor1, uploadedUrl: null, height: 2.0, fillType: 'solid' },
                                  buttonColor: '#ffffff'
                                };
                                const updated = {
                                  ...designConfig,
                                  collar: {
                                    ...currentCollar,
                                    uploadedFileUrl: null
                                  },
                                  trim: {
                                    ...currentTrim,
                                    collar: {
                                      ...currentTrim.collar,
                                      uploadedUrl: null
                                    }
                                  }
                                };
                                onDesignConfigChange(updated);
                                setPrefTrigger(prev => prev + 1);
                              }}
                            >
                              Clear
                            </button>
                          </div>
                        ) : (
                          <label className="btn btn-secondary" style={{ padding: '4px 8px', fontSize: '10px', cursor: 'pointer', textAlign: 'center', display: 'inline-block' }}>
                            Import Image
                            <input 
                              type="file" 
                              accept="image/*" 
                              onChange={(e) => handleTrimFileUpload('collar', e)} 
                              style={{ display: 'none' }} 
                            />
                          </label>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* 2. SLEEVE STRIPE TAB */}
              {trimActiveTab === 'sleeveStripe' && (
                <div style={{ background: '#F9FAFB', border: '1px solid #E5E7EB', borderRadius: '6px', padding: '8px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
                    <span style={{ fontSize: '11px', fontWeight: '700', color: '#111827' }}>Sleeve Bottom Stripe</span>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '4px', cursor: 'pointer', fontSize: '10px', fontWeight: '600', color: '#374151' }}>
                      <input 
                        type="checkbox"
                        checked={designConfig.trim?.sleeveStripe.enabled === true}
                        onChange={(e) => updateTrimConfig('sleeveStripe', { enabled: e.target.checked })}
                        style={{ accentColor: '#E4572E' }}
                      />
                      Enabled
                    </label>
                  </div>
                  {designConfig.trim?.sleeveStripe.enabled === true ? (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <input 
                        type="color" 
                        value={designConfig.trim?.sleeveStripe.color || '#171717'} 
                        onChange={(e) => updateTrimConfig('sleeveStripe', { color: e.target.value })}
                        style={{ border: 'none', background: 'none', width: '26px', height: '26px', cursor: 'pointer', padding: 0 }}
                      />
                      <input 
                        type="text" 
                        className="form-input" 
                        value={(designConfig.trim?.sleeveStripe.color || '#171717').toUpperCase()}
                        onChange={(e) => updateTrimConfig('sleeveStripe', { color: e.target.value })}
                        style={{ padding: '3px 6px', fontSize: '11px', width: '70px', borderRadius: '5px' }}
                      />
                    </div>
                  ) : (
                    <p style={{ fontSize: '10px', color: '#059669', margin: 0, fontWeight: '600' }}>
                      ✓ Sleeve design stretches seamlessly down to bottom cuff.
                    </p>
                  )}
                </div>
              )}

              {/* 3. BUTTON TAB */}
              {trimActiveTab === 'button' && (
                <div style={{ background: '#F9FAFB', padding: '8px', borderRadius: '6px', border: '1px solid #E5E7EB' }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
                    <span style={{ fontSize: '11px', fontWeight: '700', color: '#374151', display: 'flex', alignItems: 'center', gap: '5px' }}>
                      <span style={{ width: '8px', height: '8px', borderRadius: '50%', background: designConfig.trim?.buttonColor || '#ffffff', border: '1px solid #9ca3af', display: 'inline-block' }} />
                      Button Color
                    </span>
                    <div style={{ display: 'flex', gap: '4px' }}>
                      {[
                        { name: 'White', color: '#ffffff' },
                        { name: 'Black', color: '#171717' },
                        { name: 'Navy', color: '#0f172a' },
                        { name: 'Collar', color: designConfig.trim?.collar.color || designConfig.front.generatedColor1 }
                      ].map((p, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => updateButtonColor(p.color)}
                          title={`Set buttons to ${p.name}`}
                          style={{
                            width: '16px',
                            height: '16px',
                            borderRadius: '50%',
                            background: p.color,
                            border: (designConfig.trim?.buttonColor || '#ffffff').toLowerCase() === p.color.toLowerCase() ? '2px solid #E4572E' : '1px solid #d1d5db',
                            cursor: 'pointer',
                            padding: 0
                          }}
                        />
                      ))}
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <input 
                      type="color" 
                      value={designConfig.trim?.buttonColor || '#ffffff'} 
                      onChange={(e) => updateButtonColor(e.target.value)}
                      style={{ border: 'none', background: 'none', width: '26px', height: '26px', cursor: 'pointer', padding: 0 }}
                    />
                    <input 
                      type="text" 
                      className="form-input" 
                      value={(designConfig.trim?.buttonColor || '#ffffff').toUpperCase()}
                      onChange={(e) => updateButtonColor(e.target.value)}
                      style={{ padding: '3px 6px', fontSize: '11px', width: '70px', borderRadius: '5px' }}
                    />
                  </div>
                </div>
              )}

              {/* 4. PLACKET TAB */}
              {trimActiveTab === 'placket' && (
                <div style={{ background: '#F9FAFB', padding: '8px', borderRadius: '6px', border: '1px solid #E5E7EB' }}>
                  <h4 style={{ fontSize: '11px', fontWeight: '700', color: '#111827', marginBottom: '6px' }}>Placket</h4>
                  <div style={{ display: 'flex', gap: '4px', marginBottom: '6px' }}>
                    <button
                      type="button"
                      onClick={() => setPlacketMode('matchFront')}
                      style={{
                        flex: 1,
                        padding: '5px 4px',
                        fontSize: '11px',
                        fontWeight: '700',
                        borderRadius: '5px',
                        border: placketMode === 'matchFront' ? '1px solid #E4572E' : '1px solid #D1D5DB',
                        background: placketMode === 'matchFront' ? '#E4572E' : '#FFFFFF',
                        color: placketMode === 'matchFront' ? '#FFFFFF' : '#4B5563',
                        cursor: 'pointer'
                      }}
                    >
                      Match Design
                    </button>
                    <button
                      type="button"
                      onClick={() => setPlacketMode('color')}
                      style={{
                        flex: 1,
                        padding: '5px 4px',
                        fontSize: '11px',
                        fontWeight: '700',
                        borderRadius: '5px',
                        border: placketMode === 'color' ? '1px solid #E4572E' : '1px solid #D1D5DB',
                        background: placketMode === 'color' ? '#E4572E' : '#FFFFFF',
                        color: placketMode === 'color' ? '#FFFFFF' : '#4B5563',
                        cursor: 'pointer'
                      }}
                    >
                      Solid
                    </button>
                  </div>

                  {placketMode === 'matchFront' && (
                    <p style={{ fontSize: '10px', color: '#059669', margin: 0, fontWeight: '600' }}>
                      ✓ Front design fills placket seamlessly.
                    </p>
                  )}

                  {placketMode === 'color' && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <input 
                        type="color" 
                        value={designConfig.trim?.placket.color || designConfig.front.generatedColor1} 
                        onChange={(e) => updateTrimConfig('placket', { color: e.target.value })}
                        style={{ border: 'none', background: 'none', width: '26px', height: '26px', cursor: 'pointer', padding: 0 }}
                      />
                      <input 
                        type="text" 
                        className="form-input" 
                        value={(designConfig.trim?.placket.color || designConfig.front.generatedColor1).toUpperCase()}
                        onChange={(e) => updateTrimConfig('placket', { color: e.target.value })}
                        style={{ padding: '3px 6px', fontSize: '11px', width: '70px', borderRadius: '5px' }}
                      />
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Card 3: 3D Background Studio */}
            <div className="glass-card" style={{ padding: '10px 12px', background: '#FFFFFF', border: '1px solid #E8E4DE', borderRadius: '8px', boxShadow: '0 1px 4px rgba(0,0,0,0.03)' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '8px' }}>
                <Palette size={15} style={{ color: '#E4572E' }} />
                <h3 style={{ fontSize: '12px', fontWeight: '800', color: '#1F2937', margin: 0 }}>3D Studio Background</h3>
              </div>

              {/* Background Preset Buttons (Studio Dark removed) */}
              <div style={{ display: 'flex', gap: '4px', marginBottom: '8px', flexWrap: 'wrap' }}>
                {[
                  { label: 'Studio Blue', type: 'image', value: '/backgrounds/studio_blue.jpg' },
                  { label: 'Black', type: 'color', value: '#0a0a0f' },
                  { label: 'White', type: 'color', value: '#ffffff' },
                  { label: 'Slate', type: 'color', value: '#1e293b' },
                ].map((bg, idx) => {
                  const isSelected = bg.type === 'image'
                    ? threeDBgImageUrl === bg.value
                    : (!threeDBgImageUrl && threeDBgColor === bg.value);
                  return (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => {
                        if (bg.type === 'image') {
                          setThreeDBgImageUrl(bg.value);
                        } else {
                          setThreeDBgColor(bg.value);
                          setThreeDBgImageUrl(null);
                        }
                      }}
                      style={{
                        padding: '3px 7px',
                        fontSize: '10px',
                        fontWeight: '700',
                        borderRadius: '5px',
                        border: isSelected ? '2px solid #E4572E' : '1px solid #D1D5DB',
                        background: isSelected ? '#FFF7ED' : '#F9FAFB',
                        color: isSelected ? '#EA580C' : '#374151',
                        cursor: 'pointer'
                      }}
                    >
                      {bg.label}
                    </button>
                  );
                })}
              </div>

              {/* Studio Stage Color Tone (Hue & Saturation Adjustments) */}
              {threeDBgImageUrl ? (
                <div style={{ 
                  marginBottom: '8px', 
                  padding: '8px 10px', 
                  background: '#F8FAFC', 
                  borderRadius: '6px', 
                  border: '1px solid #E2E8F0' 
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
                    <span style={{ fontSize: '10.5px', fontWeight: '700', color: '#1E293B', display: 'flex', alignItems: 'center', gap: '4px' }}>
                      🎨 Studio Stage Color Tone
                    </span>
                    {(threeDBgHue !== 0 || threeDBgSaturation !== 100 || threeDBgBrightness !== 100) && (
                      <button
                        type="button"
                        onClick={() => {
                          setThreeDBgHue(0);
                          setThreeDBgSaturation(100);
                          setThreeDBgBrightness(100);
                        }}
                        style={{
                          background: 'none',
                          border: 'none',
                          color: '#E4572E',
                          fontSize: '10px',
                          fontWeight: '700',
                          cursor: 'pointer',
                          padding: 0
                        }}
                      >
                        Reset
                      </button>
                    )}
                  </div>

                  {/* 1-Click Tone Presets */}
                  <div style={{ display: 'flex', gap: '3px', marginBottom: '8px', flexWrap: 'wrap' }}>
                    {[
                      { label: 'Blue', hue: 0, sat: 100, color: '#2563eb' },
                      { label: 'Mono', hue: 0, sat: 0, color: '#475569' },
                      { label: 'Violet', hue: 50, sat: 110, color: '#7c3aed' },
                      { label: 'Red', hue: 140, sat: 110, color: '#dc2626' },
                      { label: 'Amber', hue: -180, sat: 120, color: '#d97706' },
                      { label: 'Green', hue: -120, sat: 100, color: '#059669' },
                      { label: 'Cyan', hue: -60, sat: 110, color: '#0891b2' },
                    ].map((p, i) => {
                      const isToneActive = threeDBgHue === p.hue && threeDBgSaturation === p.sat;
                      return (
                        <button
                          key={i}
                          type="button"
                          onClick={() => {
                            setThreeDBgHue(p.hue);
                            setThreeDBgSaturation(p.sat);
                            setThreeDBgBrightness(100);
                          }}
                          style={{
                            padding: '2px 5px',
                            fontSize: '9.5px',
                            fontWeight: isToneActive ? '800' : '600',
                            borderRadius: '4px',
                            border: isToneActive ? '1.5px solid #111827' : '1px solid #CBD5E1',
                            background: isToneActive ? '#1E293B' : '#FFFFFF',
                            color: isToneActive ? '#FFFFFF' : '#334155',
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '3px'
                          }}
                        >
                          <span style={{ width: '6px', height: '6px', borderRadius: '50%', background: p.color, display: 'inline-block' }} />
                          {p.label}
                        </button>
                      );
                    })}
                  </div>

                  {/* Hue Slider */}
                  <div style={{ marginBottom: '6px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '10px', fontWeight: '600', color: '#475569', marginBottom: '2px' }}>
                      <span>Hue (Color Wheel)</span>
                      <span style={{ fontWeight: '700', color: '#0F172A' }}>{threeDBgHue > 0 ? `+${threeDBgHue}°` : `${threeDBgHue}°`}</span>
                    </div>
                    <input 
                      type="range"
                      min={-180}
                      max={180}
                      step={1}
                      value={threeDBgHue}
                      onChange={(e) => setThreeDBgHue(Number(e.target.value))}
                      style={{
                        width: '100%',
                        height: '6px',
                        borderRadius: '3px',
                        background: 'linear-gradient(to right, #ff0055, #ffaa00, #aaff00, #00ffaa, #00aaff, #aa00ff, #ff0055)',
                        outline: 'none',
                        cursor: 'pointer',
                        accentColor: '#E4572E'
                      }}
                    />
                  </div>

                  {/* Saturation Slider */}
                  <div style={{ marginBottom: '6px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '10px', fontWeight: '600', color: '#475569', marginBottom: '2px' }}>
                      <span>Saturation (Vibrancy)</span>
                      <span style={{ fontWeight: '700', color: '#0F172A' }}>{threeDBgSaturation}%</span>
                    </div>
                    <input 
                      type="range"
                      min={0}
                      max={200}
                      step={1}
                      value={threeDBgSaturation}
                      onChange={(e) => setThreeDBgSaturation(Number(e.target.value))}
                      style={{
                        width: '100%',
                        height: '6px',
                        borderRadius: '3px',
                        background: 'linear-gradient(to right, #94a3b8, #3b82f6, #1d4ed8)',
                        outline: 'none',
                        cursor: 'pointer',
                        accentColor: '#E4572E'
                      }}
                    />
                  </div>

                  {/* Brightness Slider */}
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '10px', fontWeight: '600', color: '#475569', marginBottom: '2px' }}>
                      <span>Brightness (Stage Exposure)</span>
                      <span style={{ fontWeight: '700', color: '#0F172A' }}>{threeDBgBrightness}%</span>
                    </div>
                    <input 
                      type="range"
                      min={40}
                      max={160}
                      step={1}
                      value={threeDBgBrightness}
                      onChange={(e) => setThreeDBgBrightness(Number(e.target.value))}
                      style={{
                        width: '100%',
                        height: '6px',
                        borderRadius: '3px',
                        background: 'linear-gradient(to right, #0f172a, #64748b, #f8fafc)',
                        outline: 'none',
                        cursor: 'pointer',
                        accentColor: '#E4572E'
                      }}
                    />
                  </div>
                </div>
              ) : null}

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                  <input 
                    type="color" 
                    value={threeDBgColor} 
                    onChange={(e) => {
                      setThreeDBgColor(e.target.value);
                      setThreeDBgImageUrl(null);
                    }}
                    style={{ border: 'none', background: 'none', width: '26px', height: '26px', cursor: 'pointer', padding: 0 }}
                  />
                  <span style={{ fontSize: '10px', fontWeight: '700', color: '#374151' }}>{threeDBgColor.toUpperCase()}</span>
                </div>

                {threeDBgImageUrl ? (
                  <button
                    type="button"
                    onClick={() => setThreeDBgImageUrl(null)}
                    className="btn btn-secondary"
                    style={{ padding: '3px 6px', fontSize: '10px' }}
                  >
                    Remove BG
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => bgUploadInputRef.current?.click()}
                    className="btn btn-secondary"
                    style={{ padding: '3px 8px', fontSize: '10px', display: 'flex', alignItems: 'center', gap: '4px' }}
                  >
                    <Upload size={11} /> Backdrop
                  </button>
                )}
                <input 
                  ref={bgUploadInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleCustomBgUpload}
                  style={{ display: 'none' }}
                />
              </div>

              {/* Background Dimension Info in Inches */}
              <div style={{ marginTop: '6px', fontSize: '10px', color: '#6B7280', display: 'flex', alignItems: 'center', justifyContent: 'space-between', background: '#F8FAFC', padding: '4px 6px', borderRadius: '5px', border: '1px dashed #CBD5E1' }}>
                <span style={{ fontWeight: '600', color: '#475569' }}>📐 Recommended Size:</span>
                <span style={{ fontWeight: '700', color: '#1E293B' }}>16" × 9" in (1920 × 1080 px, 16:9)</span>
              </div>
            </div>

            {/* Card 4: Client 3D Mockup Export */}
            <div className="glass-card" style={{ padding: '10px 12px', background: '#FFFFFF', border: '1.5px solid #E4572E', borderRadius: '8px', boxShadow: '0 2px 8px rgba(228, 87, 46, 0.1)' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <Camera size={15} style={{ color: '#E4572E' }} />
                  <h3 style={{ fontSize: '12px', fontWeight: '800', color: '#E4572E', margin: 0 }}>Client Mockup Export</h3>
                </div>
                <span style={{ fontSize: '9px', background: '#FEF3C7', color: '#92400E', fontWeight: '700', padding: '2px 6px', borderRadius: '4px' }}>
                  📱 WhatsApp Ready
                </span>
              </div>

              {exportMockupStatus && (
                <div style={{ marginBottom: '8px', padding: '4px 8px', background: '#EFF6FF', color: '#1D4ED8', borderRadius: '5px', fontSize: '10px', fontWeight: '700', textAlign: 'center' }}>
                  {exportMockupStatus}
                </div>
              )}

              {/* Presentation Proof Canvas Format */}
              <div style={{ marginBottom: '8px', background: '#F8FAFC', padding: '5px', borderRadius: '6px', border: '1px solid #E2E8F0' }}>
                <div style={{ fontSize: '10px', fontWeight: '700', color: '#475569', marginBottom: '4px' }}>
                  Presentation Canvas Size:
                </div>
                <div style={{ display: 'flex', gap: '4px' }}>
                  <button
                    type="button"
                    onClick={() => setPresentationFormat('mobile')}
                    style={{
                      flex: 1,
                      padding: '5px 4px',
                      fontSize: '10px',
                      fontWeight: presentationFormat === 'mobile' ? '800' : '600',
                      borderRadius: '5px',
                      border: presentationFormat === 'mobile' ? '1.5px solid #E4572E' : '1px solid #CBD5E1',
                      background: presentationFormat === 'mobile' ? '#FFF7ED' : '#FFFFFF',
                      color: presentationFormat === 'mobile' ? '#EA580C' : '#475569',
                      cursor: 'pointer'
                    }}
                  >
                    📱 Mobile (WhatsApp 9:16)
                  </button>
                  <button
                    type="button"
                    onClick={() => setPresentationFormat('desktop')}
                    style={{
                      flex: 1,
                      padding: '5px 4px',
                      fontSize: '10px',
                      fontWeight: presentationFormat === 'desktop' ? '800' : '600',
                      borderRadius: '5px',
                      border: presentationFormat === 'desktop' ? '1.5px solid #E4572E' : '1px solid #CBD5E1',
                      background: presentationFormat === 'desktop' ? '#FFF7ED' : '#FFFFFF',
                      color: presentationFormat === 'desktop' ? '#EA580C' : '#475569',
                      cursor: 'pointer'
                    }}
                  >
                    🖥️ Desktop (Wide 3:2)
                  </button>
                </div>
              </div>

              {/* Top-Left Branding Customization */}
              <div style={{ marginBottom: '8px', background: '#F8FAFC', padding: '6px 8px', borderRadius: '6px', border: '1px solid #E2E8F0' }}>
                <div style={{ fontSize: '10px', fontWeight: '700', color: '#475569', marginBottom: '4px', display: 'flex', justifyContent: 'space-between' }}>
                  <span>Top-Left Branding:</span>
                  <span style={{ fontSize: '9px', color: '#059669', fontWeight: '700' }}>Your Name / Logo</span>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
                  <input
                    type="text"
                    value={presentationBrandName}
                    onChange={(e) => handleUpdateBrandName(e.target.value)}
                    placeholder="Your Brand / Company Name"
                    className="form-input"
                    style={{ padding: '4px 6px', fontSize: '10.5px', borderRadius: '4px', width: '100%', boxSizing: 'border-box' }}
                  />

                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
                    {presentationBrandLogo ? (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <img 
                          src={presentationBrandLogo} 
                          alt="Brand Logo" 
                          style={{ height: '22px', maxWidth: '70px', objectFit: 'contain', borderRadius: '3px', background: '#FFFFFF', padding: '1px', border: '1px solid #CBD5E1' }} 
                        />
                        <button
                          type="button"
                          onClick={handleRemoveLogo}
                          style={{ fontSize: '9.5px', color: '#DC2626', background: 'none', border: 'none', cursor: 'pointer', padding: 0, fontWeight: '700' }}
                        >
                          ✕ Remove Logo
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => logoUploadInputRef.current?.click()}
                        style={{
                          fontSize: '10px',
                          color: '#475569',
                          background: '#FFFFFF',
                          border: '1px dashed #CBD5E1',
                          borderRadius: '4px',
                          padding: '3px 8px',
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '4px',
                          fontWeight: '600'
                        }}
                      >
                        <Upload size={10} /> + Upload Brand Logo (PNG/JPG)
                      </button>
                    )}
                    <input
                      ref={logoUploadInputRef}
                      type="file"
                      accept="image/*"
                      onChange={handleLogoUpload}
                      style={{ display: 'none' }}
                    />
                  </div>
                </div>
              </div>

              {/* Action Buttons */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <button
                  type="button"
                  disabled={isExportingMockup}
                  onClick={handleDownloadPresentationBoard}
                  className="btn"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '6px',
                    padding: '8px 10px',
                    fontSize: '11px',
                    fontWeight: '800',
                    borderRadius: '6px',
                    background: 'linear-gradient(135deg, #E4572E 0%, #EA580C 100%)',
                    color: '#FFFFFF',
                    border: 'none',
                    boxShadow: '0 2px 6px rgba(228, 87, 46, 0.25)',
                    cursor: isExportingMockup ? 'not-allowed' : 'pointer'
                  }}
                >
                  <ImageIcon size={13} /> 
                  {presentationFormat === 'mobile' ? 'Presentation Board (WhatsApp JPG)' : 'Presentation Board (Desktop Wide JPG)'}
                </button>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '4px' }}>
                  <button
                    type="button"
                    disabled={isExportingMockup}
                    onClick={handleDownload4AnglesZip}
                    className="btn btn-secondary"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '4px',
                      padding: '6px 4px',
                      fontSize: '10px',
                      fontWeight: '700',
                      borderRadius: '6px',
                      cursor: isExportingMockup ? 'not-allowed' : 'pointer'
                    }}
                  >
                    <FolderArchive size={12} /> 4 Angles (ZIP)
                  </button>

                  <button
                    type="button"
                    disabled={isExportingMockup}
                    onClick={handleSnapshotCurrentView}
                    className="btn btn-secondary"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '4px',
                      padding: '6px 4px',
                      fontSize: '10px',
                      fontWeight: '700',
                      borderRadius: '6px',
                      cursor: isExportingMockup ? 'not-allowed' : 'pointer'
                    }}
                  >
                    <Camera size={12} /> Current View
                  </button>
                </div>
              </div>
            </div>

            {/* Return to 2D Button */}
            <button
              type="button"
              onClick={() => setActiveTab('dual')}
              className="btn btn-secondary w-full"
              style={{ padding: '9px', fontSize: '11px', fontWeight: '700', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px', borderRadius: '8px' }}
            >
              ✕ Return to 2D Artwork Designer
            </button>
          </div>
        ) : (
          <>
        {/* Step 1: Bulk ZIP Importer Card */}
        <div className="glass-card" style={{ padding: '16px', background: '#FFFFFF', border: '1px solid #E8E4DE', borderRadius: '10px', boxShadow: '0 2px 6px rgba(0,0,0,0.03)' }}>
          <h3 
            style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', cursor: 'pointer', color: '#1F2937' }}
            onClick={() => toggleCollapse('zip')}
          >
            <span style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <FolderArchive size={18} style={{ color: '#E4572E' }} /> <span style={{ fontSize: '13px', fontWeight: '700' }}>Bulk ZIP Importer</span>
            </span>
            {collapsed.zip ? <ChevronDown size={18} /> : <ChevronUp size={18} />}
          </h3>
          {!collapsed.zip && (
            <div style={{ marginTop: '14px' }}>

              <div
                onClick={() => zipInputRef.current?.click()}
                style={{
                  border: '2px dashed #E4572E',
                  borderRadius: '10px',
                  padding: '14px 12px',
                  textAlign: 'center',
                  background: 'linear-gradient(180deg, #FFF8F5 0%, #FFFFFF 100%)',
                  cursor: 'pointer',
                  transition: 'all 0.2s ease',
                  marginBottom: '10px'
                }}
              >
                <FolderArchive size={24} style={{ color: '#E4572E', margin: '0 auto 6px' }} />
                <div style={{ fontSize: '12px', fontWeight: '700', color: '#1F2937' }}>
                  Drop Corel ZIP Here or Click to Browse
                </div>
                <div style={{ fontSize: '10px', color: '#6B7280', marginTop: '2px' }}>
                  Or press <kbd style={{ padding: '1px 4px', background: '#E5E7EB', borderRadius: '3px', fontSize: '9px', fontWeight: '700' }}>Ctrl+V</kbd> to paste package
                </div>
              </div>
              <button
                type="button"
                onClick={() => zipInputRef.current?.click()}
                className="btn btn-secondary w-full"
                style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', cursor: 'pointer', padding: '9px 12px', width: '100%', borderRadius: '8px', background: '#F9FAFB' }}
              >
                <Upload size={14} /> Browse ZIP File <span style={{ fontSize: '9px', opacity: 0.75, background: 'rgba(0,0,0,0.06)', padding: '1px 5px', borderRadius: '3px' }}>Ctrl+Shift+I / Ctrl+B</span>
              </button>
            </div>
          )}
        </div>

        {/* Step 2: Text Layer Editor Card (Highlighted) */}
        <div 
          className="glass-card text-layer-editor-highlighted" 
          style={{ 
            padding: '18px', 
            background: 'linear-gradient(180deg, #FFF6F2 0%, #FFFFFF 100%)',
            border: '2px solid #E4572E',
            boxShadow: '0 6px 24px rgba(228, 87, 46, 0.16), 0 2px 6px rgba(228, 87, 46, 0.08)',
            borderRadius: '12px',
            position: 'relative'
          }}
        >
          <h3 
            style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', cursor: 'pointer', color: '#E4572E', marginBottom: collapsed.overlays ? 0 : '16px' }}
            onClick={() => toggleCollapse('overlays')}
          >
            <span style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 'bold' }}>
              <Layers size={19} style={{ color: '#E4572E' }} /> 
              <span style={{ fontSize: '14px', fontWeight: '800', color: '#E4572E', letterSpacing: '-0.01em' }}>Text Layer Editor</span>
              <span style={{ fontSize: '9px', background: '#E4572E', color: '#FFFFFF', fontWeight: '900', padding: '3px 8px', borderRadius: '12px', textTransform: 'uppercase', letterSpacing: '0.5px', boxShadow: '0 2px 6px rgba(228, 87, 46, 0.3)' }}>⭐ HIGHLIGHTED</span>
            </span>
            {collapsed.overlays ? <ChevronDown size={18} style={{ color: '#E4572E' }} /> : <ChevronUp size={18} style={{ color: '#E4572E' }} />}
          </h3>


          {!collapsed.overlays && (
            <div>
              {/* Panel Switcher for Text Overlays */}
              <div style={{ display: 'flex', gap: '5px', marginBottom: '14px', background: '#FAF8F5', padding: '4px', borderRadius: '8px', border: '1px solid #E8E4DE' }}>
                <button 
                  type="button"
                  onClick={() => {
                    if (activeTab === 'dual') setDualActivePanel('front');
                    else setActiveTab('front');
                    setPrefTrigger(prev => prev + 1);
                  }}
                  style={{
                    flex: 1,
                    padding: '7px 4px',
                    fontSize: '11px',
                    fontWeight: '800',
                    borderRadius: '6px',
                    border: (activeTab === 'dual' ? dualActivePanel === 'front' : activeTab === 'front') ? '1px solid #E4572E' : '1px solid transparent',
                    background: (activeTab === 'dual' ? dualActivePanel === 'front' : activeTab === 'front') ? '#E4572E' : 'transparent',
                    color: (activeTab === 'dual' ? dualActivePanel === 'front' : activeTab === 'front') ? '#FFFFFF' : '#6B7280',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '4px',
                    transition: 'all 0.15s ease'
                  }}
                >
                  <span>FRONT</span>
                  {(activeTab === 'dual' ? dualActivePanel === 'front' : activeTab === 'front') && <span style={{ fontSize: '8.5px', background: 'rgba(255,255,255,0.25)', color: '#fff', padding: '1px 4px', borderRadius: '3px' }}>EDIT</span>}
                </button>

                <button 
                  type="button"
                  onClick={() => {
                    if (activeTab === 'dual') setDualActivePanel('back');
                    else setActiveTab('back');
                    setPrefTrigger(prev => prev + 1);
                  }}
                  style={{
                    flex: 1,
                    padding: '7px 4px',
                    fontSize: '11px',
                    fontWeight: '800',
                    borderRadius: '6px',
                    border: (activeTab === 'dual' ? dualActivePanel === 'back' : activeTab === 'back') ? '1px solid #E4572E' : '1px solid transparent',
                    background: (activeTab === 'dual' ? dualActivePanel === 'back' : activeTab === 'back') ? '#E4572E' : 'transparent',
                    color: (activeTab === 'dual' ? dualActivePanel === 'back' : activeTab === 'back') ? '#FFFFFF' : '#6B7280',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '4px',
                    transition: 'all 0.15s ease'
                  }}
                >
                  <span>BACK</span>
                  {(activeTab === 'dual' ? dualActivePanel === 'back' : activeTab === 'back') && <span style={{ fontSize: '8.5px', background: 'rgba(255,255,255,0.25)', color: '#fff', padding: '1px 4px', borderRadius: '3px' }}>EDIT</span>}
                </button>

                <button 
                  type="button"
                  onClick={() => {
                    if (activeTab === 'dual') setDualActivePanel('a4Print');
                    else setActiveTab('a4Print');
                    setPrefTrigger(prev => prev + 1);
                  }}
                  style={{
                    flex: 1,
                    padding: '7px 4px',
                    fontSize: '11px',
                    fontWeight: '800',
                    borderRadius: '6px',
                    border: (activeTab === 'dual' ? dualActivePanel === 'a4Print' : activeTab === 'a4Print') ? '1px solid #E4572E' : '1px solid transparent',
                    background: (activeTab === 'dual' ? dualActivePanel === 'a4Print' : activeTab === 'a4Print') ? '#E4572E' : 'transparent',
                    color: (activeTab === 'dual' ? dualActivePanel === 'a4Print' : activeTab === 'a4Print') ? '#FFFFFF' : '#6B7280',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '4px',
                    transition: 'all 0.15s ease'
                  }}
                  title="Edit A4 Size Back (10&quot; × 11&quot;) Artwork & Text Positions"
                >
                  <span>A4 SIZE</span>
                  {(activeTab === 'dual' ? dualActivePanel === 'a4Print' : activeTab === 'a4Print') && <span style={{ fontSize: '8.5px', background: 'rgba(255,255,255,0.25)', color: '#fff', padding: '1px 4px', borderRadius: '3px' }}>EDIT</span>}
                </button>
              </div>

              {/* Unified Uploaded Artwork & Positioning Controls (Works on Front, Back, A4 Size, Sleeves & Collar) */}
              {(() => {
                const currentKey = activeTab === 'threeD' ? 'front' : activeTab === 'dual' ? dualActivePanel : activeTab;
                const activeBgUrl = currentKey.startsWith('sleeve')
                  ? (previewSleeveType === 'full' ? (activePanel.uploadedFileFullUrl || activePanel.uploadedFileUrl) : (activePanel.uploadedFileHalfUrl || activePanel.uploadedFileUrl))
                  : activePanel.uploadedFileUrl;
                const hasUploadedArtwork = activePanel.backgroundType === 'upload' && Boolean(activeBgUrl);
                const panelDimW = currentKey === 'a4Print' ? 10 : currentKey === 'collar' ? 18 : currentKey.startsWith('sleeve') ? 19 : (activePanel.customWidth || 22);
                const panelDimH = currentKey === 'a4Print' ? 11 : currentKey === 'collar' ? 4.5 : currentKey.startsWith('sleeve') ? (previewSleeveType === 'full' ? 25 : 11) : (activePanel.customHeight || 30);
                const panelLabel =
                  currentKey === 'front' ? 'Front Panel' :
                  currentKey === 'back' ? 'Back Panel' :
                  currentKey === 'a4Print' ? 'A4 Size Back' :
                  currentKey === 'sleeveLeft' ? 'Left Sleeve' :
                  currentKey === 'sleeveRight' ? 'Right Sleeve' : 'Collar';
                const curBgW = activePanel.bgWidth ?? panelDimW;
                const curBgH = activePanel.bgHeight ?? panelDimH;
                const curBgX = activePanel.bgX ?? 0;
                const curBgY = activePanel.bgY ?? 0;
                const curScalePct = panelDimW > 0 ? Math.round((curBgW / panelDimW) * 100) : 100;
                const curRot = activePanel.bgRotation ?? 0;
                const curOpacityPct = Math.round((activePanel.bgOpacity ?? 1) * 100);

                return (
                  <div style={{
                    marginBottom: '14px',
                    padding: '11px',
                    borderRadius: '10px',
                    background: hasUploadedArtwork || currentKey === 'a4Print' ? '#FFF8F5' : '#FAF8F5',
                    border: hasUploadedArtwork || currentKey === 'a4Print' ? '1.5px solid #FDBA74' : '1px solid #E8E4DE',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '9px'
                  }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
                      <div>
                        <span style={{ fontSize: '11.5px', fontWeight: '800', color: '#9A3412', display: 'block' }}>
                          🖼️ {panelLabel} Artwork ({panelDimW}&quot; × {panelDimH}&quot;)
                        </span>
                        <span style={{ fontSize: '9.5px', color: '#6B7280' }}>
                          {hasUploadedArtwork ? 'Drag on canvas or use precision position controls below' : 'Upload artwork PNG/JPG to position, scale, rotate & align'}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setArtboardFillModal({ isOpen: true, panelKey: currentKey })}
                        style={{
                          padding: '4px 8px',
                          fontSize: '10px',
                          fontWeight: '700',
                          borderRadius: '6px',
                          border: '1px solid #E2DED7',
                          background: '#FFFFFF',
                          color: '#374151',
                          cursor: 'pointer',
                          flexShrink: 0
                        }}
                      >
                        Fill / Color
                      </button>
                    </div>

                    <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        style={{
                          flex: 1,
                          padding: '7px 10px',
                          fontSize: '11px',
                          fontWeight: '800',
                          borderRadius: '7px',
                          border: '1px solid #E4572E',
                          background: '#E4572E',
                          color: '#FFFFFF',
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: '6px'
                        }}
                      >
                        <Upload size={13} />
                        <span>{hasUploadedArtwork ? 'Replace Artwork' : `Upload ${panelLabel} Artwork`}</span>
                      </button>
                      {hasUploadedArtwork && (
                        <>
                          <button
                            type="button"
                            onClick={() => setEditArtworkMode(prev => !prev)}
                            style={{
                              padding: '7px 9px',
                              fontSize: '10.5px',
                              fontWeight: '800',
                              borderRadius: '7px',
                              border: editArtworkMode ? '1.5px solid #0284C7' : '1px solid #CBD5E1',
                              background: editArtworkMode ? '#0284C7' : '#FFFFFF',
                              color: editArtworkMode ? '#FFFFFF' : '#1E293B',
                              cursor: 'pointer'
                            }}
                            title="Toggle direct mouse drag of uploaded artwork on the canvas (or hold Alt + drag anytime)"
                          >
                            {editArtworkMode ? '✋ Moving Art ON' : '✋ Move on Canvas'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditArtworkMode(false);
                              if (currentKey.startsWith('sleeve')) {
                                updateActivePanel(
                                  previewSleeveType === 'full'
                                    ? { uploadedFileFullUrl: null, uploadedFileUrl: null }
                                    : { uploadedFileHalfUrl: null, uploadedFileUrl: null }
                                );
                              } else {
                                updateActivePanel({ uploadedFileUrl: null });
                              }
                            }}
                            style={{
                              padding: '7px 9px',
                              fontSize: '10.5px',
                              fontWeight: '700',
                              borderRadius: '7px',
                              border: '1px solid #FECACA',
                              background: '#FEF2F2',
                              color: '#DC2626',
                              cursor: 'pointer'
                            }}
                          >
                            Clear
                          </button>
                        </>
                      )}
                    </div>

                    {(hasUploadedArtwork || currentKey === 'a4Print') && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', paddingTop: '8px', borderTop: '1px dashed #FED7AA' }}>
                        {/* 1. Quick Fit Presets + Backing Color */}
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '4px', flexWrap: 'wrap' }}>
                          <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                            <button type="button" onClick={() => snapPanelArtwork('contain')} style={{ padding: '3px 7px', fontSize: '9.5px', fontWeight: '800', borderRadius: '5px', border: '1px solid #D1D5DB', background: '#FFFFFF', color: '#374151', cursor: 'pointer' }} title="Fit whole artwork proportionally centered inside panel">Contain</button>
                            <button type="button" onClick={() => snapPanelArtwork('cover')} style={{ padding: '3px 7px', fontSize: '9.5px', fontWeight: '800', borderRadius: '5px', border: '1px solid #D1D5DB', background: '#FFFFFF', color: '#374151', cursor: 'pointer' }} title="Fill entire panel proportionally without distortion">Cover Bleed</button>
                            <button type="button" onClick={() => snapPanelArtwork('stretch')} style={{ padding: '3px 7px', fontSize: '9.5px', fontWeight: '800', borderRadius: '5px', border: '1px solid #D1D5DB', background: '#FFFFFF', color: '#374151', cursor: 'pointer' }} title="Stretch exactly to panel dimensions">Fit 100%</button>
                            <button type="button" onClick={() => snapPanelArtwork('dpi100')} style={{ padding: '3px 7px', fontSize: '9.5px', fontWeight: '800', borderRadius: '5px', border: '1px solid #D1D5DB', background: '#FFFFFF', color: '#374151', cursor: 'pointer' }} title="Reset to exact 300 DPI size & center">300 DPI</button>
                          </div>
                          <label style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '9.5px', fontWeight: '700', color: '#4B5563', cursor: 'pointer' }} title="Panel background color behind transparent PNG artwork">
                            <span>BG:</span>
                            <input
                              type="color"
                              value={activePanel.generatedColor1 || '#ffffff'}
                              onChange={(e) => updateActivePanel({ generatedColor1: e.target.value })}
                              style={{ width: '20px', height: '18px', padding: 0, border: '1px solid #D1D5DB', borderRadius: '4px', cursor: 'pointer' }}
                            />
                          </label>
                        </div>

                        {/* 2. Scale % Slider (Centered Scaling) */}
                        <div style={{ background: '#FFFFFF', border: '1px solid #E8E4DE', borderRadius: '7px', padding: '7px 8px' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '10px', fontWeight: '800', color: '#E4572E', marginBottom: '2px' }}>
                            <span>Artwork Scale (% of Panel Width):</span>
                            <span style={{ fontFamily: 'monospace' }}>{curScalePct}%</span>
                          </div>
                          <input
                            type="range"
                            min="10"
                            max="250"
                            step="1"
                            value={Math.min(250, Math.max(10, curScalePct))}
                            onChange={(e) => scalePanelArtwork(parseInt(e.target.value) || 100)}
                          />
                        </div>

                        {/* 3. 3x3 Quick Snap Grid + Fine Arrow Nudge Pad */}
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                          <div style={{ background: '#FFFFFF', border: '1px solid #E8E4DE', borderRadius: '7px', padding: '7px' }}>
                            <span style={{ fontSize: '9.5px', fontWeight: '800', color: '#374151', display: 'block', marginBottom: '5px' }}>Snap Anchor (9-Point)</span>
                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '3px' }}>
                              {([
                                ['topLeft', '↖'], ['topCenter', '↑'], ['topRight', '↗'],
                                ['midLeft', '←'], ['center', '⊕'], ['midRight', '→'],
                                ['botLeft', '↙'], ['botCenter', '↓'], ['botRight', '↘'],
                              ] as const).map(([anchorKey, symbol]) => (
                                <button
                                  key={anchorKey}
                                  type="button"
                                  onClick={() => snapPanelArtwork(anchorKey)}
                                  style={{
                                    padding: '3px 0',
                                    fontSize: '11px',
                                    fontWeight: '800',
                                    borderRadius: '4px',
                                    border: anchorKey === 'center' ? '1px solid #E4572E' : '1px solid #E5E7EB',
                                    background: anchorKey === 'center' ? '#FFF0EB' : '#F9FAFB',
                                    color: anchorKey === 'center' ? '#E4572E' : '#374151',
                                    cursor: 'pointer'
                                  }}
                                  title={`Snap to ${anchorKey}`}
                                >
                                  {symbol}
                                </button>
                              ))}
                            </div>
                          </div>

                          <div style={{ background: '#FFFFFF', border: '1px solid #E8E4DE', borderRadius: '7px', padding: '7px', display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                              <span style={{ fontSize: '9.5px', fontWeight: '800', color: '#374151' }}>Nudge</span>
                              <select
                                value={artworkNudgeStep}
                                onChange={(e) => setArtworkNudgeStep(parseFloat(e.target.value))}
                                style={{ fontSize: '9px', fontWeight: '700', padding: '1px 3px', borderRadius: '4px', border: '1px solid #D1D5DB', background: '#F9FAFB' }}
                              >
                                <option value={0.05}>0.05&quot;</option>
                                <option value={0.1}>0.10&quot;</option>
                                <option value={0.25}>0.25&quot;</option>
                                <option value={0.5}>0.50&quot;</option>
                              </select>
                            </div>
                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '3px', alignItems: 'center' }}>
                              <span />
                              <button type="button" onClick={() => nudgePanelArtwork(0, -artworkNudgeStep)} style={{ padding: '3px 0', fontSize: '11px', fontWeight: '800', borderRadius: '4px', border: '1px solid #E5E7EB', background: '#F9FAFB', cursor: 'pointer' }} title="Move Up">↑</button>
                              <span />
                              <button type="button" onClick={() => nudgePanelArtwork(-artworkNudgeStep, 0)} style={{ padding: '3px 0', fontSize: '11px', fontWeight: '800', borderRadius: '4px', border: '1px solid #E5E7EB', background: '#F9FAFB', cursor: 'pointer' }} title="Move Left">←</button>
                              <button type="button" onClick={() => snapPanelArtwork('center')} style={{ padding: '3px 0', fontSize: '9px', fontWeight: '800', borderRadius: '4px', border: '1px solid #E4572E', background: '#FFF0EB', color: '#E4572E', cursor: 'pointer' }} title="Center Artwork">Mid</button>
                              <button type="button" onClick={() => nudgePanelArtwork(artworkNudgeStep, 0)} style={{ padding: '3px 0', fontSize: '11px', fontWeight: '800', borderRadius: '4px', border: '1px solid #E5E7EB', background: '#F9FAFB', cursor: 'pointer' }} title="Move Right">→</button>
                              <span />
                              <button type="button" onClick={() => nudgePanelArtwork(0, artworkNudgeStep)} style={{ padding: '3px 0', fontSize: '11px', fontWeight: '800', borderRadius: '4px', border: '1px solid #E5E7EB', background: '#F9FAFB', cursor: 'pointer' }} title="Move Down">↓</button>
                              <span />
                            </div>
                          </div>
                        </div>

                        {/* 4. Position X / Y Sliders & Exact Inches */}
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px' }}>
                          <div style={{ background: '#FFFFFF', border: '1px solid #E8E4DE', borderRadius: '6px', padding: '5px 7px' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '9.5px', fontWeight: '700', color: '#4B5563', marginBottom: '2px' }}>
                              <span>Pos X (in)</span>
                              <input
                                type="number"
                                step="0.1"
                                value={curBgX}
                                onChange={(e) => updateBackgroundConfig({ bgX: parseFloat(e.target.value) || 0 })}
                                style={{ width: '48px', padding: '1px 4px', fontSize: '10px', fontFamily: 'monospace', fontWeight: '800', border: '1px solid #D1D5DB', borderRadius: '4px', textAlign: 'right' }}
                              />
                            </div>
                            <input
                              type="range"
                              min={-panelDimW}
                              max={panelDimW}
                              step="0.1"
                              value={curBgX}
                              onChange={(e) => updateBackgroundConfig({ bgX: parseFloat(e.target.value) })}
                            />
                          </div>
                          <div style={{ background: '#FFFFFF', border: '1px solid #E8E4DE', borderRadius: '6px', padding: '5px 7px' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '9.5px', fontWeight: '700', color: '#4B5563', marginBottom: '2px' }}>
                              <span>Pos Y (in)</span>
                              <input
                                type="number"
                                step="0.1"
                                value={curBgY}
                                onChange={(e) => updateBackgroundConfig({ bgY: parseFloat(e.target.value) || 0 })}
                                style={{ width: '48px', padding: '1px 4px', fontSize: '10px', fontFamily: 'monospace', fontWeight: '800', border: '1px solid #D1D5DB', borderRadius: '4px', textAlign: 'right' }}
                              />
                            </div>
                            <input
                              type="range"
                              min={-panelDimH}
                              max={panelDimH}
                              step="0.1"
                              value={curBgY}
                              onChange={(e) => updateBackgroundConfig({ bgY: parseFloat(e.target.value) })}
                            />
                          </div>
                        </div>

                        {/* 5. Exact Width & Height + Lock Aspect Ratio */}
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                          <div style={{ flex: 1 }}>
                            <label style={{ fontSize: '9.5px', fontWeight: '700', color: '#6B7280', display: 'block', marginBottom: '1px' }}>Width (in)</label>
                            <input
                              type="number"
                              step="0.1"
                              min="0.5"
                              value={curBgW}
                              onChange={(e) => updateBackgroundConfig({ bgWidth: parseFloat(e.target.value) || 0.5 })}
                              className="form-input"
                              style={{ padding: '4px 6px', fontSize: '11px' }}
                            />
                          </div>
                          <div style={{ flex: 1 }}>
                            <label style={{ fontSize: '9.5px', fontWeight: '700', color: '#6B7280', display: 'block', marginBottom: '1px' }}>Height (in)</label>
                            <input
                              type="number"
                              step="0.1"
                              min="0.5"
                              value={curBgH}
                              onChange={(e) => updateBackgroundConfig({ bgHeight: parseFloat(e.target.value) || 0.5 })}
                              className="form-input"
                              style={{ padding: '4px 6px', fontSize: '11px' }}
                            />
                          </div>
                          <label style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '2px', fontSize: '9px', fontWeight: '800', color: '#374151', cursor: 'pointer', paddingTop: '10px' }} title="Lock image proportions when resizing Width or Height">
                            <input
                              type="checkbox"
                              checked={activePanel.bgLockAspectRatio ?? true}
                              onChange={(e) => updateBackgroundConfig({ bgLockAspectRatio: e.target.checked })}
                            />
                            <span>Lock</span>
                          </label>
                        </div>

                        {/* 6. Rotation, Flip H/V & Opacity */}
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px' }}>
                          <div style={{ background: '#FFFFFF', border: '1px solid #E8E4DE', borderRadius: '6px', padding: '5px 7px' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '9.5px', fontWeight: '700', color: '#4B5563', marginBottom: '2px' }}>
                              <span>Rotate: <strong className="font-mono">{curRot}°</strong></span>
                              <div style={{ display: 'flex', gap: '3px' }}>
                                <button type="button" onClick={() => updateBackgroundConfig({ bgRotation: ((curRot + 90 + 180) % 360) - 180 })} style={{ fontSize: '9px', fontWeight: '800', padding: '1px 4px', borderRadius: '3px', border: '1px solid #D1D5DB', background: '#F9FAFB', cursor: 'pointer' }}>+90°</button>
                                <button type="button" onClick={() => updateBackgroundConfig({ bgRotation: 0 })} style={{ fontSize: '9px', fontWeight: '800', padding: '1px 4px', borderRadius: '3px', border: '1px solid #D1D5DB', background: '#F9FAFB', cursor: 'pointer' }}>0°</button>
                              </div>
                            </div>
                            <input
                              type="range"
                              min="-180"
                              max="180"
                              step="1"
                              value={curRot}
                              onChange={(e) => updateBackgroundConfig({ bgRotation: parseInt(e.target.value) || 0 })}
                            />
                          </div>

                          <div style={{ background: '#FFFFFF', border: '1px solid #E8E4DE', borderRadius: '6px', padding: '5px 7px', display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '9.5px', fontWeight: '700', color: '#4B5563', marginBottom: '2px' }}>
                              <span>Opacity: <strong className="font-mono">{curOpacityPct}%</strong></span>
                              <div style={{ display: 'flex', gap: '3px' }}>
                                <button
                                  type="button"
                                  onClick={() => updateBackgroundConfig({ bgFlipX: !(activePanel.bgFlipX ?? false) })}
                                  style={{
                                    fontSize: '9.5px', fontWeight: '800', padding: '1px 5px', borderRadius: '4px', cursor: 'pointer',
                                    border: activePanel.bgFlipX ? '1px solid #E4572E' : '1px solid #D1D5DB',
                                    background: activePanel.bgFlipX ? '#FFF0EB' : '#F9FAFB',
                                    color: activePanel.bgFlipX ? '#E4572E' : '#374151'
                                  }}
                                  title="Mirror Artwork Horizontally"
                                >⇄</button>
                                <button
                                  type="button"
                                  onClick={() => updateBackgroundConfig({ bgFlipY: !(activePanel.bgFlipY ?? false) })}
                                  style={{
                                    fontSize: '9.5px', fontWeight: '800', padding: '1px 5px', borderRadius: '4px', cursor: 'pointer',
                                    border: activePanel.bgFlipY ? '1px solid #E4572E' : '1px solid #D1D5DB',
                                    background: activePanel.bgFlipY ? '#FFF0EB' : '#F9FAFB',
                                    color: activePanel.bgFlipY ? '#E4572E' : '#374151'
                                  }}
                                  title="Flip Artwork Vertically"
                                >⇅</button>
                              </div>
                            </div>
                            <input
                              type="range"
                              min="10"
                              max="100"
                              step="5"
                              value={curOpacityPct}
                              onChange={(e) => updateBackgroundConfig({ bgOpacity: (parseInt(e.target.value) || 100) / 100 })}
                            />
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Sub-Tab Navigation Bar */}
              <div style={{ display: 'flex', gap: '4px', marginBottom: '14px', background: 'rgba(0,0,0,0.3)', padding: '4px', borderRadius: '8px', border: '1px solid var(--border-light)' }}>
                {/* Hide Name sub-tab for sleeve panels */}
                {!(activeTab === 'sleeveLeft' || activeTab === 'sleeveRight' || (activeTab === 'dual' && (dualActivePanel === 'sleeveLeft' || dualActivePanel === 'sleeveRight'))) && (
                <button 
                  type="button"
                  className={`btn ${overlaySubTab === 'name' ? 'btn-primary' : 'btn-secondary'}`}
                  style={{ flex: 1, padding: '6px 2px', fontSize: '11px', fontWeight: 'bold', borderRadius: '6px' }}
                  onClick={() => {
                    setOverlaySubTab('name');
                    setActiveTextLayer('name');
                  }}
                >
                  👤 Name
                </button>
                )}
                <button 
                  type="button"
                  className={`btn ${overlaySubTab === 'number' ? 'btn-primary' : 'btn-secondary'}`}
                  style={{ flex: 1, padding: '6px 2px', fontSize: '11px', fontWeight: 'bold', borderRadius: '6px' }}
                  onClick={() => {
                    setOverlaySubTab('number');
                    setActiveTextLayer('number');
                  }}
                >
                  🔢 Number
                </button>
                <button 
                  type="button"
                  className={`btn ${overlaySubTab === 'logos' ? 'btn-primary' : 'btn-secondary'}`}
                  style={{ flex: 1, padding: '6px 2px', fontSize: '11px', fontWeight: 'bold', borderRadius: '6px' }}
                  onClick={() => setOverlaySubTab('logos')}
                >
                  🛡️ Logos
                </button>
                <button 
                  type="button"
                  className={`btn ${overlaySubTab === 'sizeTag' ? 'btn-primary' : 'btn-secondary'}`}
                  style={{ flex: 1, padding: '6px 2px', fontSize: '11px', fontWeight: 'bold', borderRadius: '6px' }}
                  onClick={() => setOverlaySubTab('sizeTag')}
                >
                  🏷️ Size Tag
                </button>
              </div>

              {/* Hotkey Helper Banner */}
              <div style={{ 
                background: 'rgba(155, 77, 255, 0.08)', 
                border: '1px solid rgba(155, 77, 255, 0.3)', 
                padding: '8px 12px', 
                borderRadius: '8px', 
                marginBottom: '14px', 
                fontSize: '11px', 
                color: 'rgba(255,255,255,0.85)', 
                display: 'flex', 
                alignItems: 'center', 
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: '8px' 
              }}>
                <span>⚡ <strong>Text Alignment Shortcuts:</strong> Press <code>C</code> (Center), <code>T</code> (Top), <code>B</code> (Bottom), <code>L</code> (Left), <code>R</code> (Right)</span>
              </div>

              {/* 1. Name Config Sub-Tab */}

              <div style={{ display: overlaySubTab === "name" ? "block" : "none", paddingBottom: "8px" }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <span style={{ fontWeight: 'bold', fontSize: '13px' }}>Player Name</span>
                    <span style={{ fontSize: '10px', color: '#00e5ff', fontWeight: '800', background: 'rgba(0,229,255,0.15)', padding: '2px 6px', borderRadius: '4px', border: '1px solid rgba(0,229,255,0.3)' }}>
                      {(activeTab === 'dual' ? dualActivePanel === 'front' : activeTab === 'front') ? 'FRONT PANEL' : (activeTab === 'dual' ? dualActivePanel === 'a4Print' : activeTab === 'a4Print') ? 'A4 SIZE BACK' : 'BACK PANEL'}
                    </span>
                  </div>
                  <label className="checkbox-card" style={{ padding: '4px 8px', margin: 0, fontSize: '12px' }}>
                    <input 
                      type="checkbox" 
                      checked={activePanel.nameConfig.enabled}
                      onChange={(e) => updateTextConfig('name', { enabled: e.target.checked })}
                    />
                    Enabled
                  </label>
                </div>

                {true && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    {/* Live Size & Position Viewer Card */}
                    <div style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      background: '#F0FDF4',
                      border: '1px solid #BBF7D0',
                      borderRadius: '8px',
                      padding: '8px 10px',
                      boxShadow: '0 1px 3px rgba(0,0,0,0.04)'
                    }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                        <span style={{ width: '7px', height: '7px', borderRadius: '50%', background: '#10B981', display: 'inline-block', boxShadow: '0 0 6px rgba(16,185,129,0.8)' }} />
                        <span style={{ fontSize: '10.5px', fontWeight: '800', color: '#166534' }}>LIVE SIZE:</span>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontFamily: 'monospace', fontWeight: '800', fontSize: '11px', color: '#1E293B' }}>
                        <span>W: <strong style={{ color: '#0F172A' }}>{(liveTextMetrics?.layer === 'name' ? liveTextMetrics.w : 0).toFixed(1)}"</strong></span>
                        <span>H: <strong style={{ color: '#0F172A' }}>{(liveTextMetrics?.layer === 'name' ? liveTextMetrics.h : 0).toFixed(1)}"</strong></span>
                        <span style={{ color: '#CBD5E1' }}>|</span>
                        <span>X: <strong style={{ color: '#0F172A' }}>{(liveTextMetrics?.layer === 'name' ? liveTextMetrics.x : 0).toFixed(1)}"</strong></span>
                        <span>Y: <strong style={{ color: '#0F172A' }}>{(liveTextMetrics?.layer === 'name' ? liveTextMetrics.y : 0).toFixed(1)}"</strong></span>
                      </div>
                    </div>

                    {/* Vertically Type Feature Toggle (Default: OFF, used rarely) */}
                    <div style={{
                      background: activePanel.nameConfig.isVertical ? '#FFF5F2' : '#F9FAFB',
                      border: activePanel.nameConfig.isVertical ? '1.5px solid #E4572E' : '1px solid #E5E7EB',
                      borderRadius: '8px',
                      padding: '7px 10px',
                      transition: 'all 0.15s ease'
                    }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                          <span style={{ fontSize: '13px' }}>↕️</span>
                          <span style={{ fontSize: '11px', fontWeight: '800', color: activePanel.nameConfig.isVertical ? '#E4572E' : '#374151' }}>
                            Vertically Type
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            const nextState = !activePanel.nameConfig.isVertical;
                            updateTextConfig('name', { 
                              isVertical: nextState,
                              verticalAlign: activePanel.nameConfig.verticalAlign || 'top'
                            });
                          }}
                          style={{
                            padding: '3px 9px',
                            fontSize: '10px',
                            fontWeight: '800',
                            borderRadius: '5px',
                            border: 'none',
                            background: activePanel.nameConfig.isVertical ? '#E4572E' : '#E5E7EB',
                            color: activePanel.nameConfig.isVertical ? '#FFFFFF' : '#4B5563',
                            cursor: 'pointer',
                            transition: 'all 0.15s ease'
                          }}
                          title="Toggle vertically typed player name"
                        >
                          {activePanel.nameConfig.isVertical ? 'ON' : 'OFF'}
                        </button>
                      </div>

                      {/* Options appear ONLY when Vertically Type is ON */}
                      {activePanel.nameConfig.isVertical && (
                        <div style={{ marginTop: '8px', paddingTop: '8px', borderTop: '1px dashed #FCD7C8', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                          <div>
                            <div style={{ fontSize: '10px', fontWeight: '700', color: '#6B7280', marginBottom: '4px' }}>
                              Vertical Alignment:
                            </div>
                            <div style={{ display: 'flex', gap: '5px' }}>
                              <button
                                type="button"
                                onClick={() => updateTextConfig('name', { verticalAlign: 'top' })}
                                style={{
                                  flex: 1,
                                  padding: '5px 4px',
                                  fontSize: '10px',
                                  fontWeight: '800',
                                  borderRadius: '5px',
                                  border: (activePanel.nameConfig.verticalAlign === 'top' || !activePanel.nameConfig.verticalAlign) ? '1.5px solid #E4572E' : '1px solid #D1D5DB',
                                  background: (activePanel.nameConfig.verticalAlign === 'top' || !activePanel.nameConfig.verticalAlign) ? '#E4572E' : '#FFFFFF',
                                  color: (activePanel.nameConfig.verticalAlign === 'top' || !activePanel.nameConfig.verticalAlign) ? '#FFFFFF' : '#374151',
                                  cursor: 'pointer'
                                }}
                              >
                                ⬆ Top Align
                              </button>
                              <button
                                type="button"
                                onClick={() => updateTextConfig('name', { verticalAlign: 'center' })}
                                style={{
                                  flex: 1,
                                  padding: '5px 4px',
                                  fontSize: '10px',
                                  fontWeight: '800',
                                  borderRadius: '5px',
                                  border: activePanel.nameConfig.verticalAlign === 'center' ? '1.5px solid #E4572E' : '1px solid #D1D5DB',
                                  background: activePanel.nameConfig.verticalAlign === 'center' ? '#E4572E' : '#FFFFFF',
                                  color: activePanel.nameConfig.verticalAlign === 'center' ? '#FFFFFF' : '#374151',
                                  cursor: 'pointer'
                                }}
                              >
                                ↕ Center
                              </button>
                              <button
                                type="button"
                                onClick={() => updateTextConfig('name', { verticalAlign: 'bottom' })}
                                style={{
                                  flex: 1,
                                  padding: '5px 4px',
                                  fontSize: '10px',
                                  fontWeight: '800',
                                  borderRadius: '5px',
                                  border: activePanel.nameConfig.verticalAlign === 'bottom' ? '1.5px solid #E4572E' : '1px solid #D1D5DB',
                                  background: activePanel.nameConfig.verticalAlign === 'bottom' ? '#E4572E' : '#FFFFFF',
                                  color: activePanel.nameConfig.verticalAlign === 'bottom' ? '#FFFFFF' : '#374151',
                                  cursor: 'pointer'
                                }}
                              >
                                ⬇ Bottom Align
                              </button>
                            </div>
                          </div>

                          {/* Max Text Height (in) */}
                          <div>
                            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '10px', color: '#6B7280', fontWeight: '700', marginBottom: '3px' }}>
                              <span>Max Text Height (in):</span>
                              <span style={{ color: '#E4572E', fontWeight: '800' }}>{activePanel.nameConfig.maxH ?? 18}"</span>
                            </div>
                            <div style={{ display: 'flex', gap: '5px', alignItems: 'center' }}>
                              <input 
                                type="number" 
                                step="0.5" 
                                min="4"
                                max="28"
                                className="form-input" 
                                value={activePanel.nameConfig.maxH ?? 18}
                                onChange={(e) => updateTextConfig('name', { maxH: parseFloat(e.target.value) || 18 })}
                                style={{ padding: '3px 6px', fontSize: '11px', width: '75px', fontWeight: '700' }}
                              />
                              <div style={{ display: 'flex', gap: '3px', flex: 1 }}>
                                <button type="button" className="btn btn-secondary" style={{ flex: 1, padding: '3px 2px', fontSize: '9px', fontWeight: activePanel.nameConfig.maxH === 14 ? '800' : 'normal' }} onClick={() => updateTextConfig('name', { maxH: 14 })}>14"</button>
                                <button type="button" className="btn btn-secondary" style={{ flex: 1, padding: '3px 2px', fontSize: '9px', fontWeight: activePanel.nameConfig.maxH === 16 ? '800' : 'normal' }} onClick={() => updateTextConfig('name', { maxH: 16 })}>16"</button>
                                <button type="button" className="btn btn-secondary" style={{ flex: 1, padding: '3px 2px', fontSize: '9px', fontWeight: (activePanel.nameConfig.maxH === 18 || activePanel.nameConfig.maxH === undefined) ? '800' : 'normal' }} onClick={() => updateTextConfig('name', { maxH: 18 })}>18"</button>
                                <button type="button" className="btn btn-secondary" style={{ flex: 1, padding: '3px 2px', fontSize: '9px', fontWeight: activePanel.nameConfig.maxH === 22 ? '800' : 'normal' }} onClick={() => updateTextConfig('name', { maxH: 22 })}>22"</button>
                              </div>
                            </div>
                          </div>

                          {/* Horizontal Placement X% slider */}
                          <div>
                            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '10px', color: '#6B7280', fontWeight: '700', marginBottom: '3px' }}>
                              <span>Horizontal Position (X%):</span>
                              <span style={{ color: '#E4572E', fontWeight: '800' }}>{activePanel.nameConfig.xPos ?? 50}%</span>
                            </div>
                            <input 
                              type="range" 
                              min="10" 
                              max="90" 
                              value={activePanel.nameConfig.xPos ?? 50}
                              onChange={(e) => updateTextConfig('name', { xPos: parseInt(e.target.value) })}
                            />
                            <div style={{ display: 'flex', gap: '4px', marginTop: '3px' }}>
                              <button type="button" className="btn btn-secondary" style={{ flex: 1, padding: '2px 4px', fontSize: '9px' }} onClick={() => updateTextConfig('name', { xPos: 25 })}>Left (25%)</button>
                              <button type="button" className="btn btn-secondary" style={{ flex: 1, padding: '2px 4px', fontSize: '9px' }} onClick={() => updateTextConfig('name', { xPos: 50 })}>Center (50%)</button>
                              <button type="button" className="btn btn-secondary" style={{ flex: 1, padding: '2px 4px', fontSize: '9px' }} onClick={() => updateTextConfig('name', { xPos: 75 })}>Right (75%)</button>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Horizontal Position (X%) - Front & A4 Size Panels */}
                    {(activeTab === 'dual' ? (dualActivePanel === 'front' || dualActivePanel === 'a4Print') : (activeTab === 'front' || activeTab === 'a4Print')) && (
                      <div style={{ background: '#FFF4F0', border: '1px solid #F5C4B2', padding: '8px', borderRadius: '6px' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11px', color: '#E4572E', fontWeight: '700', marginBottom: '4px' }}>
                          <span>Horizontal Position (X%):</span>
                          <span>{activePanel.nameConfig.xPos ?? 50}%</span>
                        </div>
                        <input 
                          type="range" 
                          min="0" 
                          max="100" 
                          value={activePanel.nameConfig.xPos ?? 50}
                          onChange={(e) => updateTextConfig('name', { xPos: parseInt(e.target.value) })}
                        />
                        <div style={{ display: 'flex', gap: '4px', marginTop: '6px' }}>
                          <button type="button" className="btn btn-secondary" style={{ flex: 1, padding: '2px 4px', fontSize: '10px' }} onClick={() => updateTextConfig('name', { xPos: 25, align: 'center' })}>Left (25%)</button>
                          <button type="button" className="btn btn-secondary" style={{ flex: 1, padding: '2px 4px', fontSize: '10px' }} onClick={() => updateTextConfig('name', { xPos: 50, align: 'center' })}>Center (50%)</button>
                          <button type="button" className="btn btn-secondary" style={{ flex: 1, padding: '2px 4px', fontSize: '10px' }} onClick={() => updateTextConfig('name', { xPos: 75, align: 'center' })}>Right (75%)</button>
                        </div>
                      </div>
                    )}

                    <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11px', color: 'var(--text-muted)', marginBottom: '4px' }}>
                        <span>Vertical Position (Y%):</span>
                        <span>{activePanel.nameConfig.yPos}%</span>
                      </div>
                      <input 
                        type="range" 
                        min="0" 
                        max="100" 
                        value={activePanel.nameConfig.yPos}
                        onChange={(e) => updateTextConfig('name', { yPos: parseInt(e.target.value) })}
                      />
                    </div>

                    <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11px', color: 'var(--text-muted)', marginBottom: '4px' }}>
                        <span>Horizontal Spacing (Letter Spacing):</span>
                        <span>{activePanel.nameConfig.letterSpacing || 0} in</span>
                      </div>
                      <input 
                        type="range" 
                        min="0" 
                        max="1" 
                        step="0.02" 
                        value={activePanel.nameConfig.letterSpacing || 0}
                        onChange={(e) => updateTextConfig('name', { letterSpacing: parseFloat(e.target.value) })}
                      />
                    </div>

                    <div className="form-row">
                      <div className="form-group" style={{ margin: 0 }}>
                        <label className="form-label" style={{ fontSize: '11px' }}>Font Size (in):</label>
                        <input 
                          type="number" 
                          step="0.1" 
                          className="form-input" 
                          value={activePanel.nameConfig.fontSize}
                          onChange={(e) => updateTextConfig('name', { fontSize: parseFloat(e.target.value) || 1 })}
                          style={{ padding: '6px' }}
                        />
                      </div>
                      <div className="form-group" style={{ margin: 0 }}>
                        <label className="form-label" style={{ fontSize: '11px' }}>
                          {activePanel.nameConfig.isVertical ? 'Max Height (in):' : 'Max Width (in):'}
                        </label>
                        <input 
                          type="number" 
                          step="0.5" 
                          className="form-input" 
                          value={activePanel.nameConfig.isVertical ? (activePanel.nameConfig.maxH ?? 18) : (activePanel.nameConfig.maxW ?? 11)}
                          onChange={(e) => {
                            const val = parseFloat(e.target.value);
                            if (activePanel.nameConfig.isVertical) {
                              updateTextConfig('name', { maxH: val || 18 });
                            } else {
                              updateTextConfig('name', { maxW: val || 11 });
                            }
                          }}
                          style={{ padding: '6px' }}
                        />
                      </div>
                    </div>

                    {/* Width Stretch (Horizontal Scale) */}
                    <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11px', color: 'var(--text-muted)', marginBottom: '4px' }}>
                        <span>Width Stretch (Horizontal Scale):</span>
                        <span style={{ fontWeight: '700', color: '#E4572E' }}>
                          {Math.round((activePanel.nameConfig.scaleX ?? 1.10) * 100)}% {activePanel.nameConfig.scaleX === 1.10 || activePanel.nameConfig.scaleX === undefined ? '(Default Wide +10%)' : ''}
                        </span>
                      </div>
                      <input 
                        type="range" 
                        min="70" 
                        max="150" 
                        step="5" 
                        value={Math.round((activePanel.nameConfig.scaleX ?? 1.10) * 100)}
                        onChange={(e) => updateTextConfig('name', { scaleX: parseInt(e.target.value) / 100 })}
                      />
                      <div style={{ display: 'flex', gap: '4px', marginTop: '4px' }}>
                        <button type="button" className="btn btn-secondary" style={{ flex: 1, padding: '2px 4px', fontSize: '10px' }} onClick={() => updateTextConfig('name', { scaleX: 1.0 })}>Normal (100%)</button>
                        <button type="button" className="btn btn-secondary" style={{ flex: 1, padding: '2px 4px', fontSize: '10px', fontWeight: 'bold', color: '#E4572E' }} onClick={() => updateTextConfig('name', { scaleX: 1.10 })}>Wide (110%)</button>
                        <button type="button" className="btn btn-secondary" style={{ flex: 1, padding: '2px 4px', fontSize: '10px' }} onClick={() => updateTextConfig('name', { scaleX: 1.20 })}>Extra Wide (120%)</button>
                      </div>
                    </div>

                    <div className="form-row">
                      <div className="form-group" style={{ margin: 0 }}>
                        <label className="form-label" style={{ fontSize: '11px' }}>Font Style:</label>
                        <select 
                          className="form-select" 
                          value={
                            (activePanel.nameConfig.fontFamily === 'barcelona_2013_by_hd' || activePanel.nameConfig.fontFamily === 'Barcelona 2013 HD')
                              ? 'Barcelona_2013_HD'
                              : (activePanel.nameConfig.fontFamily || 'OldSport02AthleticNcv-E0gj')
                          }
                          onChange={(e) => updateTextConfig('name', { fontFamily: e.target.value })}
                          style={{ padding: '6px' }}
                        >
                          <optgroup label="Default Studio Fonts">
                            <option value="OldSport02AthleticNcv-E0gj">Old Sport Athletic (Default)</option>
                            <option value="OldSport01CollegeNcv-aeGm">Old Sport College</option>
                            <option value="Jersey M54">Jersey M54</option>
                            <option value="Barcelona_2013_HD">Barcelona 2013 HD</option>
                            <option value="Pop Warner">Pop Warner</option>
                            <option value="Calligraphy">Calligraphy Script</option>
                            <option value="Eaglore 2">Eaglore 2</option>
                            <option value="Khand-Bold">Khand Bold</option>
                            <option value="Khand-SemiBold">Khand SemiBold</option>
                            <option value="fhf">FHF Sport</option>
                          </optgroup>
                          <optgroup label="System Fonts">
                            <option value="Impact">Impact (Bold Athletic)</option>
                            <option value="Arial">Arial Bold</option>
                            <option value="Trebuchet MS">Trebuchet (Modern Sans)</option>
                            <option value="Times New Roman">Times (Classic Serif)</option>
                          </optgroup>
                          {customFonts.length > 0 && (
                            <optgroup label="Custom Uploaded Fonts">
                              {customFonts.map(font => (
                                <option key={font.name} value={font.name}>{font.name}</option>
                              ))}
                            </optgroup>
                          )}
                        </select>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: '4px' }}>
                          <span style={{ fontSize: '10px', color: 'var(--text-muted)' }}>Weight:</span>
                          <div style={{ display: 'flex', gap: '3px' }}>
                            <button
                              type="button"
                              onClick={() => updateTextConfig('name', { fontWeight: 'normal' })}
                              style={{
                                padding: '1px 6px',
                                fontSize: '9px',
                                fontWeight: '700',
                                borderRadius: '3px',
                                border: 'none',
                                background: (!activePanel.nameConfig.fontWeight || activePanel.nameConfig.fontWeight === 'normal') ? 'var(--color-primary)' : 'rgba(255,255,255,0.08)',
                                color: (!activePanel.nameConfig.fontWeight || activePanel.nameConfig.fontWeight === 'normal') ? '#fff' : 'var(--text-muted)',
                                cursor: 'pointer'
                              }}
                              title="Original Font Weight (Clean vector thickness, identical to Illustrator)"
                            >
                              Normal (Original)
                            </button>
                            <button
                              type="button"
                              onClick={() => updateTextConfig('name', { fontWeight: 'bold' })}
                              style={{
                                padding: '1px 6px',
                                fontSize: '9px',
                                fontWeight: '700',
                                borderRadius: '3px',
                                border: 'none',
                                background: activePanel.nameConfig.fontWeight === 'bold' ? 'var(--color-primary)' : 'rgba(255,255,255,0.08)',
                                color: activePanel.nameConfig.fontWeight === 'bold' ? '#fff' : 'var(--text-muted)',
                                cursor: 'pointer'
                              }}
                              title="Bold Weight"
                            >
                              Bold
                            </button>
                          </div>
                        </div>
                      </div>
                      <div className="form-group" style={{ margin: 0 }}>
                        <label className="form-label" style={{ fontSize: '11px' }}>Text Effect:</label>
                        <select 
                          className="form-select" 
                          value={activePanel.nameConfig.effect || 'none'}
                          onChange={(e) => updateTextConfig('name', { effect: e.target.value as any })}
                          style={{ padding: '6px' }}
                        >
                          <option value="none">Flat (Normal)</option>
                          <option value="arch">Arched Curve</option>
                          <option value="shadow">Drop Shadow</option>
                        </select>
                      </div>
                    </div>

                    {activePanel.nameConfig.effect === 'arch' && (
                      <div style={{ background: 'rgba(255,255,255,0.03)', padding: '10px', borderRadius: '6px', border: '1px solid var(--border-light)', marginTop: '4px' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11px', color: 'var(--text-muted)', marginBottom: '4px' }}>
                          <span style={{ fontWeight: '600', color: 'var(--color-primary)' }}>Arc Curve Intensity:</span>
                          <span style={{ fontWeight: '700', color: 'var(--text-color)' }}>{activePanel.nameConfig.curveAmount ?? 35}%</span>
                        </div>
                        <input 
                          type="range" 
                          min="5" 
                          max="100" 
                          step="1" 
                          value={activePanel.nameConfig.curveAmount ?? 35}
                          onChange={(e) => updateTextConfig('name', { curveAmount: parseInt(e.target.value, 10) || 35 })}
                          style={{ width: '100%', accentColor: 'var(--color-primary)' }}
                        />
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '9px', color: 'var(--text-muted)', marginTop: '3px' }}>
                          <span>Gentle (5%)</span>
                          <span>Default (35%)</span>
                          <span>Deep Arch (100%)</span>
                        </div>
                      </div>
                    )}

                    <div className="form-row">
                      <div className="form-group" style={{ margin: 0 }}>
                        <label className="form-label" style={{ fontSize: '11px' }}>Case Style:</label>
                        <select 
                          className="form-select" 
                          value={activePanel.nameConfig.caseType}
                          onChange={(e) => updateTextConfig('name', { caseType: e.target.value as any })}
                          style={{ padding: '6px' }}
                        >
                          <option value="uppercase">ALL UPPERCASE</option>
                          <option value="normal">As Typed</option>
                        </select>
                      </div>
                      <div className="form-group" style={{ margin: 0 }}>
                        <label className="form-label" style={{ fontSize: '11px' }}>Alignment:</label>
                        <div style={{ display: 'flex', border: '1px solid var(--border-light)', borderRadius: '4px', overflow: 'hidden' }}>
                          <button
                            type="button"
                            className="btn"
                            style={{ flex: 1, padding: '6px 0', border: 'none', background: activePanel.nameConfig.align === 'left' ? 'var(--color-primary)' : 'transparent', color: activePanel.nameConfig.align === 'left' ? '#fff' : 'var(--text-color)', cursor: 'pointer', display: 'flex', justifyContent: 'center' }}
                            onClick={() => updateTextConfig('name', { align: 'left' })}
                            title="Align Left"
                          >
                            <AlignLeft size={14} />
                          </button>
                          <button
                            type="button"
                            className="btn"
                            style={{ flex: 1, padding: '6px 0', border: 'none', borderLeft: '1px solid var(--border-light)', borderRight: '1px solid var(--border-light)', background: (!activePanel.nameConfig.align || activePanel.nameConfig.align === 'center') ? 'var(--color-primary)' : 'transparent', color: (!activePanel.nameConfig.align || activePanel.nameConfig.align === 'center') ? '#fff' : 'var(--text-color)', cursor: 'pointer', display: 'flex', justifyContent: 'center' }}
                            onClick={() => updateTextConfig('name', { align: 'center' })}
                            title="Align Center"
                          >
                            <AlignCenter size={14} />
                          </button>
                          <button
                            type="button"
                            className="btn"
                            style={{ flex: 1, padding: '6px 0', border: 'none', background: activePanel.nameConfig.align === 'right' ? 'var(--color-primary)' : 'transparent', color: activePanel.nameConfig.align === 'right' ? '#fff' : 'var(--text-color)', cursor: 'pointer', display: 'flex', justifyContent: 'center' }}
                            onClick={() => updateTextConfig('name', { align: 'right' })}
                            title="Align Right"
                          >
                            <AlignRight size={14} />
                          </button>
                        </div>
                      </div>
                    </div>

                {/* Fill Style & Texture Controls for Name */}
                <div style={{ background: 'rgba(255,255,255,0.03)', padding: '10px', borderRadius: '6px', border: '1px solid var(--border-light)', marginTop: '4px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                    <label className="form-label" style={{ fontSize: '11px', margin: 0, fontWeight: 'bold', color: 'var(--color-secondary)' }}>
                      Name Fill Style & Texture:
                    </label>
                    <div style={{ display: 'flex', gap: '4px' }}>
                      <button
                        type="button"
                        className={`btn ${(!activePanel.nameConfig.fillType || activePanel.nameConfig.fillType === 'solid') ? 'btn-primary' : 'btn-secondary'}`}
                        style={{ padding: '2px 8px', fontSize: '10px' }}
                        onClick={() => updateTextConfig('name', { fillType: 'solid' })}
                      >
                        Solid
                      </button>
                      <button
                        type="button"
                        className={`btn ${activePanel.nameConfig.fillType === 'gradient' ? 'btn-primary' : 'btn-secondary'}`}
                        style={{ padding: '2px 8px', fontSize: '10px' }}
                        onClick={() => updateTextConfig('name', { fillType: 'gradient', gradientColor1: activePanel.nameConfig.gradientColor1 || activePanel.nameConfig.color || '#00f0ff', gradientColor2: activePanel.nameConfig.gradientColor2 || '#ff0055' })}
                      >
                        Gradient
                      </button>
                      <button
                        type="button"
                        className={`btn ${activePanel.nameConfig.fillType === 'texture' ? 'btn-primary' : 'btn-secondary'}`}
                        style={{ padding: '2px 8px', fontSize: '10px' }}
                        onClick={() => updateTextConfig('name', { fillType: 'texture' })}
                      >
                        Texture
                      </button>
                    </div>
                  </div>

                  {(!activePanel.nameConfig.fillType || activePanel.nameConfig.fillType === 'solid') && (
                    <div className="form-row">
                      <div className="form-group" style={{ margin: 0, flex: 1 }}>
                        <label className="form-label" style={{ fontSize: '10px' }}>Fill Color:</label>
                        <input 
                          type="color" 
                          value={activePanel.nameConfig.color}
                          onChange={(e) => updateTextConfig('name', { color: e.target.value })}
                          style={{ border: 'none', background: 'none', width: '100%', height: '26px', cursor: 'pointer' }}
                        />
                      </div>
                    </div>
                  )}

                  {activePanel.nameConfig.fillType === 'gradient' && (() => {
                    const stops = activePanel.nameConfig.gradientStops || [activePanel.nameConfig.gradientColor1 || '#00f0ff', activePanel.nameConfig.gradientColor2 || '#ff0055'];
                    const dir = activePanel.nameConfig.gradientDirection || 'vertical';
                    const gradAngle = dir === 'horizontal' ? '90deg' : dir === 'diagonal' ? '135deg' : dir === 'radial' ? '90deg' : '180deg';
                    const previewBg = dir === 'radial'
                      ? `radial-gradient(circle, ${stops.join(', ')})`
                      : `linear-gradient(${gradAngle}, ${stops.join(', ')})`;
                    return (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                        {/* Open Full Photoshop Gradient Editor Button */}
                        <button
                          type="button"
                          className="btn btn-secondary"
                          onClick={() => {
                            setGradientModalTarget('name');
                            setIsGradientModalOpen(true);
                          }}
                          style={{
                            width: '100%',
                            padding: '6px 10px',
                            fontSize: '11px',
                            fontWeight: '800',
                            borderRadius: '6px',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: '6px',
                            background: '#FFF4F0',
                            borderColor: '#F5C4B2',
                            color: '#E4572E',
                            cursor: 'pointer'
                          }}
                        >
                          🎨 Open Photoshop Gradient Editor
                        </button>

                        {/* Gradient Preview Bar */}
                        <div
                          style={{
                            height: '24px', borderRadius: '6px', border: '1px solid #E2DED7',
                            background: previewBg, cursor: 'pointer',
                            boxShadow: '0 1px 4px rgba(0,0,0,0.06)'
                          }}
                          onClick={() => {
                            setGradientModalTarget('name');
                            setIsGradientModalOpen(true);
                          }}
                          title="Click to open Photoshop Gradient Editor"
                        />

                        {/* Direction Selector */}
                        <div style={{ display: 'flex', gap: '3px' }}>
                          {(['vertical', 'horizontal', 'diagonal', 'radial'] as const).map(d => (
                            <button key={d} type="button"
                              className={`btn ${dir === d ? 'btn-primary' : 'btn-secondary'}`}
                              style={{ flex: 1, padding: '3px 0', fontSize: '9px', fontWeight: '700', textTransform: 'uppercase', letterSpacing: '0.03em' }}
                              onClick={() => updateTextConfig('name', { gradientDirection: d })}
                            >{d === 'vertical' ? '↕' : d === 'horizontal' ? '↔' : d === 'diagonal' ? '⤡' : '◎'} {d.slice(0, 4)}</button>
                          ))}
                        </div>

                        {/* Color Stops Header */}
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <label className="form-label" style={{ fontSize: '10px', margin: 0, fontWeight: 'bold', color: '#94a3b8' }}>
                            Color Stops ({stops.length}):
                          </label>
                          <button type="button" className="btn btn-secondary"
                            style={{ padding: '2px 6px', fontSize: '9px', display: 'flex', alignItems: 'center', gap: '3px', color: '#E4572E', background: '#FFF4F0', borderColor: '#F5C4B2' }}
                            onClick={() => updateTextConfig('name', { gradientStops: [...stops, '#eab308'], fillType: 'gradient' })}
                          ><Plus size={9} /> Add Stop</button>
                        </div>

                        {/* Individual Color Stop Pickers */}
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                          {stops.map((color, idx) => (
                            <div key={idx} style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                              <span style={{ fontSize: '9px', color: 'var(--text-muted)', fontWeight: '700', minWidth: '14px' }}>
                                {idx + 1}
                              </span>
                              <input
                                type="color"
                                value={color.startsWith('#') && color.length >= 4 ? color : '#00e5ff'}
                                onChange={(e) => {
                                  const updated = [...stops];
                                  updated[idx] = e.target.value;
                                  updateTextConfig('name', { gradientStops: updated, gradientColor1: updated[0], gradientColor2: updated[updated.length - 1] });
                                }}
                                style={{ width: '28px', height: '22px', border: 'none', borderRadius: '4px', cursor: 'pointer', background: 'transparent', padding: 0 }}
                              />
                              <input
                                type="text"
                                value={color}
                                onChange={(e) => {
                                  let val = e.target.value.trim();
                                  const updated = [...stops];
                                  updated[idx] = val;
                                  updateTextConfig('name', { gradientStops: updated, gradientColor1: updated[0], gradientColor2: updated[updated.length - 1] });
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    let val = (e.target as HTMLInputElement).value.trim();
                                    if (val && !val.startsWith('#')) val = '#' + val;
                                    const updated = [...stops];
                                    updated[idx] = val;
                                    updateTextConfig('name', { gradientStops: updated, gradientColor1: updated[0], gradientColor2: updated[updated.length - 1] });
                                    (e.target as HTMLInputElement).blur();
                                  }
                                }}
                                style={{ flex: 1, fontSize: '11px', padding: '3px 8px', borderRadius: '4px', background: '#FAF8F5', border: '1px solid #E2DED7', color: '#1F2937', fontFamily: 'monospace', fontWeight: '700' }}
                              />
                              {stops.length > 2 && (
                                <button type="button"
                                  style={{ background: 'rgba(255,50,50,0.15)', border: 'none', borderRadius: '4px', padding: '3px 6px', cursor: 'pointer', color: '#ff4444', fontSize: '10px', fontWeight: '900' }}
                                  onClick={() => {
                                    const updated = stops.filter((_, i) => i !== idx);
                                    updateTextConfig('name', { gradientStops: updated, gradientColor1: updated[0], gradientColor2: updated[updated.length - 1] });
                                  }}
                                  title="Remove stop"
                                >✕</button>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })()}

                  {activePanel.nameConfig.fillType === 'texture' && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                      <label className="btn btn-secondary" style={{ padding: '6px', fontSize: '11px', cursor: 'pointer', textAlign: 'center', display: 'block' }}>
                        {activePanel.nameConfig.textureUrl ? '🔄 Change Texture' : '⬆️ Upload Texture'}
                        <input type="file" accept="image/*" onChange={(e) => handleTextTextureUpload('name', e)} style={{ display: 'none' }} />
                      </label>
                      {activePanel.nameConfig.textureUrl && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <img src={activePanel.nameConfig.textureUrl} style={{ width: '40px', height: '40px', objectFit: 'cover', borderRadius: '4px', border: '1px solid var(--border-default)', flexShrink: 0 }} alt="Texture" />
                            <div style={{ flex: 1 }}>
                              <div style={{ fontSize: '10px', color: '#10b981', fontWeight: 'bold' }}>✓ Texture Loaded</div>
                              <button type="button" style={{ fontSize: '9px', color: '#ff4444', background: 'rgba(255,50,50,0.1)', border: 'none', borderRadius: '3px', padding: '1px 6px', cursor: 'pointer', marginTop: '2px' }} onClick={() => updateTextConfig('name', { textureUrl: null, fillType: 'solid' })}>✕ Remove</button>
                            </div>
                          </div>
                          <div style={{ background: 'rgba(255,255,255,0.03)', padding: '8px', borderRadius: '6px', border: '1px solid var(--border-light)' }}>
                            <div style={{ fontSize: '9px', fontWeight: '700', color: 'var(--text-muted)', marginBottom: '6px', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Position & Scale</div>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                <span style={{ fontSize: '9px', color: 'var(--text-muted)', minWidth: '12px', fontWeight: '700' }}>X</span>
                                <input type="range" min={0} max={100} step={1} value={activePanel.nameConfig.textureOffsetX ?? 50} onChange={(e) => updateTextConfig('name', { textureOffsetX: Number(e.target.value) })} style={{ flex: 1 }} />
                                <span style={{ fontSize: '9px', color: 'var(--text-muted)', minWidth: '26px', textAlign: 'right' }}>{activePanel.nameConfig.textureOffsetX ?? 50}%</span>
                              </div>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                <span style={{ fontSize: '9px', color: 'var(--text-muted)', minWidth: '12px', fontWeight: '700' }}>Y</span>
                                <input type="range" min={0} max={100} step={1} value={activePanel.nameConfig.textureOffsetY ?? 50} onChange={(e) => updateTextConfig('name', { textureOffsetY: Number(e.target.value) })} style={{ flex: 1 }} />
                                <span style={{ fontSize: '9px', color: 'var(--text-muted)', minWidth: '26px', textAlign: 'right' }}>{activePanel.nameConfig.textureOffsetY ?? 50}%</span>
                              </div>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                <span style={{ fontSize: '9px', color: 'var(--text-muted)', minWidth: '12px', fontWeight: '700' }}>S</span>
                                <input type="range" min={25} max={300} step={5} value={Math.round((activePanel.nameConfig.textureScale ?? 1.0) * 100)} onChange={(e) => updateTextConfig('name', { textureScale: Number(e.target.value) / 100 })} style={{ flex: 1 }} />
                                <span style={{ fontSize: '9px', color: 'var(--text-muted)', minWidth: '26px', textAlign: 'right' }}>{Math.round((activePanel.nameConfig.textureScale ?? 1.0) * 100)}%</span>
                              </div>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                {/* Multi-Stroke Outline Controls for Name */}
                <StrokeControlsManager
                  label="Name Stroke / Outline"
                  config={activePanel.nameConfig}
                  targetKey="name"
                  onUpdate={(fields) => updateTextConfig('name', fields)}
                  onOpenGradientModal={(targetId) => {
                    setGradientModalTarget(targetId);
                    setIsGradientModalOpen(true);
                  }}
                />
              </div>
              </div>
              )}
              </div>


              {/* 2. Number Config Sub-Tab */}

              <div style={{ display: overlaySubTab === "number" ? "block" : "none", paddingBottom: "8px" }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <span style={{ fontWeight: 'bold', fontSize: '13px' }}>Player Number</span>
                    <span style={{ fontSize: '10px', color: '#00e5ff', fontWeight: '800', background: 'rgba(0,229,255,0.15)', padding: '2px 6px', borderRadius: '4px', border: '1px solid rgba(0,229,255,0.3)' }}>
                      {(activeTab === 'dual' ? dualActivePanel === 'front' : activeTab === 'front') ? 'FRONT PANEL' : (activeTab === 'dual' ? dualActivePanel === 'a4Print' : activeTab === 'a4Print') ? 'A4 SIZE BACK' : 'BACK PANEL'}
                    </span>
                  </div>
                  <label className="checkbox-card" style={{ padding: '4px 8px', margin: 0, fontSize: '12px' }}>
                    <input 
                      type="checkbox" 
                      checked={activePanel.numberConfig.enabled}
                      onChange={(e) => updateTextConfig('number', { enabled: e.target.checked })}
                    />
                    Enabled
                  </label>
                </div>

                {true && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    {/* Live Size & Position Viewer Card */}
                    <div style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      background: '#F0FDF4',
                      border: '1px solid #BBF7D0',
                      borderRadius: '8px',
                      padding: '8px 10px',
                      boxShadow: '0 1px 3px rgba(0,0,0,0.04)'
                    }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                        <span style={{ width: '7px', height: '7px', borderRadius: '50%', background: '#10B981', display: 'inline-block', boxShadow: '0 0 6px rgba(16,185,129,0.8)' }} />
                        <span style={{ fontSize: '10.5px', fontWeight: '800', color: '#166534' }}>LIVE SIZE:</span>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontFamily: 'monospace', fontWeight: '800', fontSize: '11px', color: '#1E293B' }}>
                        <span>W: <strong style={{ color: '#0F172A' }}>{(liveTextMetrics?.layer === 'number' ? liveTextMetrics.w : 0).toFixed(1)}"</strong></span>
                        <span>H: <strong style={{ color: '#0F172A' }}>{(liveTextMetrics?.layer === 'number' ? liveTextMetrics.h : 0).toFixed(1)}"</strong></span>
                        <span style={{ color: '#CBD5E1' }}>|</span>
                        <span>X: <strong style={{ color: '#0F172A' }}>{(liveTextMetrics?.layer === 'number' ? liveTextMetrics.x : 0).toFixed(1)}"</strong></span>
                        <span>Y: <strong style={{ color: '#0F172A' }}>{(liveTextMetrics?.layer === 'number' ? liveTextMetrics.y : 0).toFixed(1)}"</strong></span>
                      </div>
                    </div>

                    {/* Horizontal Position (X%) - Front & A4 Size Panels */}
                    {(activeTab === 'dual' ? (dualActivePanel === 'front' || dualActivePanel === 'a4Print') : (activeTab === 'front' || activeTab === 'a4Print')) && (
                      <div style={{ background: '#FFF4F0', border: '1px solid #F5C4B2', padding: '8px', borderRadius: '6px' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11px', color: '#E4572E', fontWeight: '700', marginBottom: '4px' }}>
                          <span>Horizontal Position (X%):</span>
                          <span>{activePanel.numberConfig.xPos ?? 50}%</span>
                        </div>
                        <input 
                          type="range" 
                          min="0" 
                          max="100" 
                          value={activePanel.numberConfig.xPos ?? 50}
                          onChange={(e) => updateTextConfig('number', { xPos: parseInt(e.target.value) })}
                        />
                        <div style={{ display: 'flex', gap: '4px', marginTop: '6px' }}>
                          <button type="button" className="btn btn-secondary" style={{ flex: 1, padding: '2px 4px', fontSize: '10px' }} onClick={() => updateTextConfig('number', { xPos: 25, align: 'center' })}>Left (25%)</button>
                          <button type="button" className="btn btn-secondary" style={{ flex: 1, padding: '2px 4px', fontSize: '10px' }} onClick={() => updateTextConfig('number', { xPos: 50, align: 'center' })}>Center (50%)</button>
                          <button type="button" className="btn btn-secondary" style={{ flex: 1, padding: '2px 4px', fontSize: '10px' }} onClick={() => updateTextConfig('number', { xPos: 75, align: 'center' })}>Right (75%)</button>
                        </div>
                      </div>
                    )}

                    <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11px', color: 'var(--text-muted)', marginBottom: '4px' }}>
                        <span>Vertical Position (Y%):</span>
                        <span>{activePanel.numberConfig.yPos}%</span>
                      </div>
                      <input 
                        type="range" 
                        min="0" 
                        max="100" 
                        value={activePanel.numberConfig.yPos}
                        onChange={(e) => updateTextConfig('number', { yPos: parseInt(e.target.value) })}
                      />
                    </div>

                    <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11px', color: 'var(--text-muted)', marginBottom: '4px' }}>
                        <span>Horizontal Spacing (Digit Spacing):</span>
                        <span>{activePanel.numberConfig.letterSpacing || 0} in</span>
                      </div>
                      <input 
                        type="range" 
                        min="0" 
                        max="1" 
                        step="0.02" 
                        value={activePanel.numberConfig.letterSpacing || 0}
                        onChange={(e) => updateTextConfig('number', { letterSpacing: parseFloat(e.target.value) })}
                      />
                    </div>

                    <div className="form-row">
                      <div className="form-group" style={{ margin: 0 }}>
                        <label className="form-label" style={{ fontSize: '11px' }}>Font Size (in):</label>
                        <input 
                          type="number" 
                          step="0.5" 
                          className="form-input" 
                          value={activePanel.numberConfig.fontSize}
                          onChange={(e) => updateTextConfig('number', { fontSize: parseFloat(e.target.value) || 5 })}
                          style={{ padding: '6px' }}
                        />
                      </div>
                      <div className="form-group" style={{ margin: 0 }}>
                        <label className="form-label" style={{ fontSize: '11px' }}>Max Width (in):</label>
                        <input 
                          type="number" 
                          step="0.5" 
                          className="form-input" 
                          value={activePanel.numberConfig.maxW ?? 9}
                          onChange={(e) => updateTextConfig('number', { maxW: parseFloat(e.target.value) || 9 })}
                          style={{ padding: '6px' }}
                        />
                      </div>
                    </div>

                    {/* Width Condense (Horizontal Scale) */}
                    <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11px', color: 'var(--text-muted)', marginBottom: '4px' }}>
                        <span>Width Condense (Horizontal Scale):</span>
                        <span style={{ fontWeight: '700', color: '#E4572E' }}>
                          {Math.round((activePanel.numberConfig.scaleX ?? 0.90) * 100)}% {activePanel.numberConfig.scaleX === 0.90 || activePanel.numberConfig.scaleX === undefined ? '(Default Condensed -10%)' : ''}
                        </span>
                      </div>
                      <input 
                        type="range" 
                        min="70" 
                        max="130" 
                        step="5" 
                        value={Math.round((activePanel.numberConfig.scaleX ?? 0.90) * 100)}
                        onChange={(e) => updateTextConfig('number', { scaleX: parseInt(e.target.value) / 100 })}
                      />
                      <div style={{ display: 'flex', gap: '4px', marginTop: '4px' }}>
                        <button type="button" className="btn btn-secondary" style={{ flex: 1, padding: '2px 4px', fontSize: '10px' }} onClick={() => updateTextConfig('number', { scaleX: 0.80 })}>Slim (80%)</button>
                        <button type="button" className="btn btn-secondary" style={{ flex: 1, padding: '2px 4px', fontSize: '10px', fontWeight: 'bold', color: '#E4572E' }} onClick={() => updateTextConfig('number', { scaleX: 0.90 })}>Condensed (90%)</button>
                        <button type="button" className="btn btn-secondary" style={{ flex: 1, padding: '2px 4px', fontSize: '10px' }} onClick={() => updateTextConfig('number', { scaleX: 1.0 })}>Normal (100%)</button>
                      </div>
                    </div>

                    <div className="form-row">
                      <div className="form-group" style={{ margin: 0 }}>
                        <label className="form-label" style={{ fontSize: '11px' }}>Font Style:</label>
                        <select 
                          className="form-select" 
                          value={
                            (activePanel.numberConfig.fontFamily === 'barcelona_2013_by_hd' || activePanel.numberConfig.fontFamily === 'Barcelona 2013 HD')
                              ? 'Barcelona_2013_HD'
                              : (activePanel.numberConfig.fontFamily || 'OldSport02AthleticNcv-E0gj')
                          }
                          onChange={(e) => updateTextConfig('number', { fontFamily: e.target.value })}
                          style={{ padding: '6px' }}
                        >
                          <optgroup label="Default Studio Fonts">
                            <option value="OldSport02AthleticNcv-E0gj">Old Sport Athletic (Default)</option>
                            <option value="OldSport01CollegeNcv-aeGm">Old Sport College</option>
                            <option value="Jersey M54">Jersey M54</option>
                            <option value="Barcelona_2013_HD">Barcelona 2013 HD</option>
                            <option value="Pop Warner">Pop Warner</option>
                            <option value="Calligraphy">Calligraphy Script</option>
                            <option value="Eaglore 2">Eaglore 2</option>
                            <option value="Khand-Bold">Khand Bold</option>
                            <option value="Khand-SemiBold">Khand SemiBold</option>
                            <option value="fhf">FHF Sport</option>
                          </optgroup>
                          <optgroup label="System Fonts">
                            <option value="Impact">Impact (Bold Athletic)</option>
                            <option value="Arial">Arial Bold</option>
                            <option value="Trebuchet MS">Trebuchet (Modern Sans)</option>
                            <option value="Times New Roman">Times (Classic Serif)</option>
                          </optgroup>
                          {customFonts.length > 0 && (
                            <optgroup label="Custom Uploaded Fonts">
                              {customFonts.map(font => (
                                <option key={font.name} value={font.name}>{font.name}</option>
                              ))}
                            </optgroup>
                          )}
                        </select>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: '4px' }}>
                          <span style={{ fontSize: '10px', color: 'var(--text-muted)' }}>Weight:</span>
                          <div style={{ display: 'flex', gap: '3px' }}>
                            <button
                              type="button"
                              onClick={() => updateTextConfig('number', { fontWeight: 'normal' })}
                              style={{
                                padding: '1px 6px',
                                fontSize: '9px',
                                fontWeight: '700',
                                borderRadius: '3px',
                                border: 'none',
                                background: (!activePanel.numberConfig.fontWeight || activePanel.numberConfig.fontWeight === 'normal') ? 'var(--color-primary)' : 'rgba(255,255,255,0.08)',
                                color: (!activePanel.numberConfig.fontWeight || activePanel.numberConfig.fontWeight === 'normal') ? '#fff' : 'var(--text-muted)',
                                cursor: 'pointer'
                              }}
                              title="Original Font Weight (Clean vector thickness, identical to Illustrator)"
                            >
                              Normal (Original)
                            </button>
                            <button
                              type="button"
                              onClick={() => updateTextConfig('number', { fontWeight: 'bold' })}
                              style={{
                                padding: '1px 6px',
                                fontSize: '9px',
                                fontWeight: '700',
                                borderRadius: '3px',
                                border: 'none',
                                background: activePanel.numberConfig.fontWeight === 'bold' ? 'var(--color-primary)' : 'rgba(255,255,255,0.08)',
                                color: activePanel.numberConfig.fontWeight === 'bold' ? '#fff' : 'var(--text-muted)',
                                cursor: 'pointer'
                              }}
                              title="Bold Weight"
                            >
                              Bold
                            </button>
                          </div>
                        </div>
                      </div>
                      <div className="form-group" style={{ margin: 0 }}>
                        <label className="form-label" style={{ fontSize: '11px' }}>Alignment:</label>
                        <div style={{ display: 'flex', border: '1px solid var(--border-light)', borderRadius: '4px', overflow: 'hidden' }}>
                          <button
                            type="button"
                            className="btn"
                            style={{ flex: 1, padding: '6px 0', border: 'none', background: activePanel.numberConfig.align === 'left' ? 'var(--color-primary)' : 'transparent', color: activePanel.numberConfig.align === 'left' ? '#fff' : 'var(--text-color)', cursor: 'pointer', display: 'flex', justifyContent: 'center' }}
                            onClick={() => updateTextConfig('number', { align: 'left' })}
                            title="Align Left"
                          >
                            <AlignLeft size={14} />
                          </button>
                          <button
                            type="button"
                            className="btn"
                            style={{ flex: 1, padding: '6px 0', border: 'none', borderLeft: '1px solid var(--border-light)', borderRight: '1px solid var(--border-light)', background: (!activePanel.numberConfig.align || activePanel.numberConfig.align === 'center') ? 'var(--color-primary)' : 'transparent', color: (!activePanel.numberConfig.align || activePanel.numberConfig.align === 'center') ? '#fff' : 'var(--text-color)', cursor: 'pointer', display: 'flex', justifyContent: 'center' }}
                            onClick={() => updateTextConfig('number', { align: 'center' })}
                            title="Align Center"
                          >
                            <AlignCenter size={14} />
                          </button>
                          <button
                            type="button"
                            className="btn"
                            style={{ flex: 1, padding: '6px 0', border: 'none', background: activePanel.numberConfig.align === 'right' ? 'var(--color-primary)' : 'transparent', color: activePanel.numberConfig.align === 'right' ? '#fff' : 'var(--text-color)', cursor: 'pointer', display: 'flex', justifyContent: 'center' }}
                            onClick={() => updateTextConfig('number', { align: 'right' })}
                            title="Align Right"
                          >
                            <AlignRight size={14} />
                          </button>
                        </div>
                      </div>
                    </div>

                {/* Fill Style & Texture Controls for Number */}
                <div style={{ background: 'rgba(255,255,255,0.03)', padding: '10px', borderRadius: '6px', border: '1px solid var(--border-light)', marginTop: '4px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                    <label className="form-label" style={{ fontSize: '11px', margin: 0, fontWeight: 'bold', color: 'var(--color-secondary)' }}>
                      Number Fill Style & Texture:
                    </label>
                    <div style={{ display: 'flex', gap: '4px' }}>
                      <button
                        type="button"
                        className={`btn ${(!activePanel.numberConfig.fillType || activePanel.numberConfig.fillType === 'solid') ? 'btn-primary' : 'btn-secondary'}`}
                        style={{ padding: '2px 8px', fontSize: '10px' }}
                        onClick={() => updateTextConfig('number', { fillType: 'solid' })}
                      >
                        Solid
                      </button>
                      <button
                        type="button"
                        className={`btn ${activePanel.numberConfig.fillType === 'gradient' ? 'btn-primary' : 'btn-secondary'}`}
                        style={{ padding: '2px 8px', fontSize: '10px' }}
                        onClick={() => updateTextConfig('number', { fillType: 'gradient', gradientColor1: activePanel.numberConfig.gradientColor1 || activePanel.numberConfig.color || '#00f0ff', gradientColor2: activePanel.numberConfig.gradientColor2 || '#ff0055' })}
                      >
                        Gradient
                      </button>
                      <button
                        type="button"
                        className={`btn ${activePanel.numberConfig.fillType === 'texture' ? 'btn-primary' : 'btn-secondary'}`}
                        style={{ padding: '2px 8px', fontSize: '10px' }}
                        onClick={() => updateTextConfig('number', { fillType: 'texture' })}
                      >
                        Texture
                      </button>
                    </div>
                  </div>

                  {(!activePanel.numberConfig.fillType || activePanel.numberConfig.fillType === 'solid') && (
                    <div className="form-row">
                      <div className="form-group" style={{ margin: 0, flex: 1 }}>
                        <label className="form-label" style={{ fontSize: '10px' }}>Fill Color:</label>
                        <input 
                          type="color" 
                          value={activePanel.numberConfig.color}
                          onChange={(e) => updateTextConfig('number', { color: e.target.value })}
                          style={{ border: 'none', background: 'none', width: '100%', height: '26px', cursor: 'pointer' }}
                        />
                      </div>
                    </div>
                  )}

                  {activePanel.numberConfig.fillType === 'gradient' && (() => {
                    const stops = activePanel.numberConfig.gradientStops || [activePanel.numberConfig.gradientColor1 || '#00f0ff', activePanel.numberConfig.gradientColor2 || '#ff0055'];
                    const dir = activePanel.numberConfig.gradientDirection || 'vertical';
                    const gradAngle = dir === 'horizontal' ? '90deg' : dir === 'diagonal' ? '135deg' : dir === 'radial' ? '90deg' : '180deg';
                    const previewBg = dir === 'radial'
                      ? `radial-gradient(circle, ${stops.join(', ')})`
                      : `linear-gradient(${gradAngle}, ${stops.join(', ')})`;
                    return (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                        {/* Open Full Photoshop Gradient Editor Button */}
                        <button
                          type="button"
                          className="btn btn-secondary"
                          onClick={() => {
                            setGradientModalTarget('number');
                            setIsGradientModalOpen(true);
                          }}
                          style={{
                            width: '100%',
                            padding: '6px 10px',
                            fontSize: '11px',
                            fontWeight: '800',
                            borderRadius: '6px',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: '6px',
                            background: '#FFF4F0',
                            borderColor: '#F5C4B2',
                            color: '#E4572E',
                            cursor: 'pointer'
                          }}
                        >
                          🎨 Open Photoshop Gradient Editor
                        </button>

                        {/* Gradient Preview Bar */}
                        <div
                          style={{
                            height: '24px', borderRadius: '6px', border: '1px solid #E2DED7',
                            background: previewBg, cursor: 'pointer',
                            boxShadow: '0 1px 4px rgba(0,0,0,0.06)'
                          }}
                          onClick={() => {
                            setGradientModalTarget('number');
                            setIsGradientModalOpen(true);
                          }}
                          title="Click to open Photoshop Gradient Editor"
                        />

                        {/* Direction Selector */}
                        <div style={{ display: 'flex', gap: '3px' }}>
                          {(['vertical', 'horizontal', 'diagonal', 'radial'] as const).map(d => (
                            <button key={d} type="button"
                              className={`btn ${dir === d ? 'btn-primary' : 'btn-secondary'}`}
                              style={{ flex: 1, padding: '3px 0', fontSize: '9px', fontWeight: '700', textTransform: 'uppercase', letterSpacing: '0.03em' }}
                              onClick={() => updateTextConfig('number', { gradientDirection: d })}
                            >{d === 'vertical' ? '↕' : d === 'horizontal' ? '↔' : d === 'diagonal' ? '⤡' : '◎'} {d.slice(0, 4)}</button>
                          ))}
                        </div>

                        {/* Color Stops Header */}
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <label className="form-label" style={{ fontSize: '10px', margin: 0, fontWeight: 'bold', color: '#94a3b8' }}>
                            Color Stops ({stops.length}):
                          </label>
                          <button type="button" className="btn btn-secondary"
                            style={{ padding: '2px 6px', fontSize: '9px', display: 'flex', alignItems: 'center', gap: '3px', color: '#E4572E', background: '#FFF4F0', borderColor: '#F5C4B2' }}
                            onClick={() => updateTextConfig('number', { gradientStops: [...stops, '#eab308'], fillType: 'gradient' })}
                          ><Plus size={9} /> Add Stop</button>
                        </div>

                        {/* Individual Color Stop Pickers */}
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                          {stops.map((color, idx) => (
                            <div key={idx} style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                              <span style={{ fontSize: '9px', color: 'var(--text-muted)', fontWeight: '700', minWidth: '14px' }}>
                                {idx + 1}
                              </span>
                              <input
                                type="color"
                                value={color.startsWith('#') && color.length >= 4 ? color : '#00e5ff'}
                                onChange={(e) => {
                                  const updated = [...stops];
                                  updated[idx] = e.target.value;
                                  updateTextConfig('number', { gradientStops: updated, gradientColor1: updated[0], gradientColor2: updated[updated.length - 1] });
                                }}
                                style={{ width: '28px', height: '22px', border: 'none', borderRadius: '4px', cursor: 'pointer', background: 'transparent', padding: 0 }}
                              />
                              <input
                                type="text"
                                value={color}
                                onChange={(e) => {
                                  let val = e.target.value.trim();
                                  const updated = [...stops];
                                  updated[idx] = val;
                                  updateTextConfig('number', { gradientStops: updated, gradientColor1: updated[0], gradientColor2: updated[updated.length - 1] });
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    let val = (e.target as HTMLInputElement).value.trim();
                                    if (val && !val.startsWith('#')) val = '#' + val;
                                    const updated = [...stops];
                                    updated[idx] = val;
                                    updateTextConfig('number', { gradientStops: updated, gradientColor1: updated[0], gradientColor2: updated[updated.length - 1] });
                                    (e.target as HTMLInputElement).blur();
                                  }
                                }}
                                style={{ flex: 1, fontSize: '11px', padding: '3px 8px', borderRadius: '4px', background: '#FAF8F5', border: '1px solid #E2DED7', color: '#1F2937', fontFamily: 'monospace', fontWeight: '700' }}
                              />
                              {stops.length > 2 && (
                                <button type="button"
                                  style={{ background: 'rgba(255,50,50,0.15)', border: 'none', borderRadius: '4px', padding: '3px 6px', cursor: 'pointer', color: '#ff4444', fontSize: '10px', fontWeight: '900' }}
                                  onClick={() => {
                                    const updated = stops.filter((_, i) => i !== idx);
                                    updateTextConfig('number', { gradientStops: updated, gradientColor1: updated[0], gradientColor2: updated[updated.length - 1] });
                                  }}
                                  title="Remove stop"
                                >✕</button>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })()}

                  {activePanel.numberConfig.fillType === 'texture' && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                      <label className="btn btn-secondary" style={{ padding: '6px', fontSize: '11px', cursor: 'pointer', textAlign: 'center', display: 'block' }}>
                        {activePanel.numberConfig.textureUrl ? '🔄 Change Texture' : '⬆️ Upload Texture'}
                        <input type="file" accept="image/*" onChange={(e) => handleTextTextureUpload('number', e)} style={{ display: 'none' }} />
                      </label>
                      {activePanel.numberConfig.textureUrl && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <img src={activePanel.numberConfig.textureUrl} style={{ width: '40px', height: '40px', objectFit: 'cover', borderRadius: '4px', border: '1px solid var(--border-default)', flexShrink: 0 }} alt="Texture" />
                            <div style={{ flex: 1 }}>
                              <div style={{ fontSize: '10px', color: '#10b981', fontWeight: 'bold' }}>✓ Texture Loaded</div>
                              <button type="button" style={{ fontSize: '9px', color: '#ff4444', background: 'rgba(255,50,50,0.1)', border: 'none', borderRadius: '3px', padding: '1px 6px', cursor: 'pointer', marginTop: '2px' }} onClick={() => updateTextConfig('number', { textureUrl: null, fillType: 'solid' })}>✕ Remove</button>
                            </div>
                          </div>
                          <div style={{ background: 'rgba(255,255,255,0.03)', padding: '8px', borderRadius: '6px', border: '1px solid var(--border-light)' }}>
                            <div style={{ fontSize: '9px', fontWeight: '700', color: 'var(--text-muted)', marginBottom: '6px', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Position & Scale</div>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                <span style={{ fontSize: '9px', color: 'var(--text-muted)', minWidth: '12px', fontWeight: '700' }}>X</span>
                                <input type="range" min={0} max={100} step={1} value={activePanel.numberConfig.textureOffsetX ?? 50} onChange={(e) => updateTextConfig('number', { textureOffsetX: Number(e.target.value) })} style={{ flex: 1 }} />
                                <span style={{ fontSize: '9px', color: 'var(--text-muted)', minWidth: '26px', textAlign: 'right' }}>{activePanel.numberConfig.textureOffsetX ?? 50}%</span>
                              </div>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                <span style={{ fontSize: '9px', color: 'var(--text-muted)', minWidth: '12px', fontWeight: '700' }}>Y</span>
                                <input type="range" min={0} max={100} step={1} value={activePanel.numberConfig.textureOffsetY ?? 50} onChange={(e) => updateTextConfig('number', { textureOffsetY: Number(e.target.value) })} style={{ flex: 1 }} />
                                <span style={{ fontSize: '9px', color: 'var(--text-muted)', minWidth: '26px', textAlign: 'right' }}>{activePanel.numberConfig.textureOffsetY ?? 50}%</span>
                              </div>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                <span style={{ fontSize: '9px', color: 'var(--text-muted)', minWidth: '12px', fontWeight: '700' }}>S</span>
                                <input type="range" min={25} max={300} step={5} value={Math.round((activePanel.numberConfig.textureScale ?? 1.0) * 100)} onChange={(e) => updateTextConfig('number', { textureScale: Number(e.target.value) / 100 })} style={{ flex: 1 }} />
                                <span style={{ fontSize: '9px', color: 'var(--text-muted)', minWidth: '26px', textAlign: 'right' }}>{Math.round((activePanel.numberConfig.textureScale ?? 1.0) * 100)}%</span>
                              </div>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Multi-Stroke Outline Controls for Number */}
                <StrokeControlsManager
                  label="Number Stroke / Outline"
                  config={activePanel.numberConfig}
                  targetKey="number"
                  onUpdate={(fields) => updateTextConfig('number', fields)}
                  onOpenGradientModal={(targetId) => {
                    setGradientModalTarget(targetId);
                    setIsGradientModalOpen(true);
                  }}
                />
              </div>
              )}
              </div>


              {/* 3. Logos Sub-Tab */}

                <div style={{ display: overlaySubTab === "logos" ? "flex" : "none", flexDirection: "column", gap: "14px", paddingBottom: "8px" }}>
                  {/* Left Chest Logo */}
                  {(activeTab === 'front' || activeTab === 'dual' || activeTab === 'a4Print') && (
                    <div style={{ background: 'rgba(255,255,255,0.02)', padding: '12px', borderRadius: '6px', border: '1px solid var(--border-light)' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                        <span style={{ fontSize: '12px', fontWeight: 'bold' }}>Left Chest Logo / Crest</span>
                        <label className="checkbox-card" style={{ padding: '2px 6px', margin: 0, fontSize: '11px' }}>
                          <input 
                            type="checkbox" 
                            checked={activePanel.leftChestLogo?.enabled ?? false} 
                            onChange={(e) => updateLogoConfig('leftChest', { enabled: e.target.checked })}
                          />
                          Enable
                        </label>
                      </div>

                      {activePanel.leftChestLogo?.enabled && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginTop: '8px' }}>
                          <div style={{ display: 'flex', gap: '8px' }}>
                            <label className="btn btn-secondary" style={{ flex: 1, padding: '6px', fontSize: '11px', cursor: 'pointer', textAlign: 'center' }}>
                              Import Logo Image
                              <input 
                                type="file" 
                                accept="image/*" 
                                onChange={(e) => handleLogoFileUpload('leftChest', e)} 
                                style={{ display: 'none' }} 
                              />
                            </label>
                            {activePanel.leftChestLogo?.uploadedUrl && (
                              <button 
                                className="btn" 
                                style={{ padding: '6px', fontSize: '10px', background: 'rgba(255,23,68,0.2)', border: 'none', color: '#ff1744' }}
                                onClick={() => updateLogoConfig('leftChest', { uploadedUrl: null })}
                              >
                                Clear
                              </button>
                            )}
                          </div>

                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginTop: '-2px', marginBottom: '4px' }}>
                            <label className="checkbox-card" style={{ padding: '4px 8px', margin: 0, fontSize: '11px', display: 'flex', alignItems: 'center', gap: '6px', background: 'rgba(255,255,255,0.02)', border: '1px solid var(--border-light)', borderRadius: '4px', cursor: 'pointer' }}>
                              <input 
                                type="checkbox" 
                                checked={activePanel.leftChestLogo?.lockAspectRatio ?? true}
                                onChange={(e) => updateLogoConfig('leftChest', { lockAspectRatio: e.target.checked })}
                              />
                              Lock Proportions
                            </label>
                          </div>

                          <div className="grid-2">
                            <div className="form-group" style={{ margin: 0 }}>
                              <label className="form-label" style={{ fontSize: '10px' }}>Width (in):</label>
                              <input 
                                type="number" 
                                step="0.2" 
                                className="form-input" 
                                value={activePanel.leftChestLogo?.width ?? 3.5} 
                                onChange={(e) => updateLogoConfig('leftChest', { width: parseFloat(e.target.value) || 0 })}
                                style={{ padding: '4px', fontSize: '11px' }}
                              />
                            </div>
                            <div className="form-group" style={{ margin: 0 }}>
                              <label className="form-label" style={{ fontSize: '10px' }}>Height (in):</label>
                              <input 
                                type="number" 
                                step="0.2" 
                                className="form-input" 
                                value={activePanel.leftChestLogo?.height ?? 3.5} 
                                onChange={(e) => updateLogoConfig('leftChest', { height: parseFloat(e.target.value) || 0 })}
                                style={{ padding: '4px', fontSize: '11px' }}
                              />
                            </div>
                          </div>

                          <div>
                            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '10px', color: 'var(--text-muted)' }}>
                              <span>Horizontal Pos (X) (in):</span>
                              <span>{activePanel.leftChestLogo?.xPos ?? 6.0} in</span>
                            </div>
                            <input 
                              type="range" 
                              min="0" 
                              max={physicalWidth}
                              step="0.1"
                              value={activePanel.leftChestLogo?.xPos ?? 6.0}
                              onChange={(e) => updateLogoConfig('leftChest', { xPos: parseFloat(e.target.value) })}
                            />
                          </div>

                          <div>
                            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '10px', color: 'var(--text-muted)' }}>
                              <span>Vertical Pos (Y) (in):</span>
                              <span>{activePanel.leftChestLogo?.yPos ?? 7.0} in</span>
                            </div>
                            <input 
                              type="range" 
                              min="0" 
                              max={physicalHeight}
                              step="0.1"
                              value={activePanel.leftChestLogo?.yPos ?? 7.0}
                              onChange={(e) => updateLogoConfig('leftChest', { yPos: parseFloat(e.target.value) })}
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Right Chest Logo */}
                  {(activeTab === 'front' || activeTab === 'dual') && (
                    <div style={{ background: 'rgba(255,255,255,0.02)', padding: '12px', borderRadius: '6px', border: '1px solid var(--border-light)' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                        <span style={{ fontSize: '12px', fontWeight: 'bold' }}>Right Chest Logo / Brand</span>
                        <label className="checkbox-card" style={{ padding: '2px 6px', margin: 0, fontSize: '11px' }}>
                          <input 
                            type="checkbox" 
                            checked={activePanel.rightChestLogo?.enabled ?? false} 
                            onChange={(e) => updateLogoConfig('rightChest', { enabled: e.target.checked })}
                          />
                          Enable
                        </label>
                      </div>

                      {activePanel.rightChestLogo?.enabled && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginTop: '8px' }}>
                          <div style={{ display: 'flex', gap: '8px' }}>
                            <label className="btn btn-secondary" style={{ flex: 1, padding: '6px', fontSize: '11px', cursor: 'pointer', textAlign: 'center' }}>
                              Import Logo Image
                              <input 
                                type="file" 
                                accept="image/*" 
                                onChange={(e) => handleLogoFileUpload('rightChest', e)} 
                                style={{ display: 'none' }} 
                              />
                            </label>
                            {activePanel.rightChestLogo?.uploadedUrl && (
                              <button 
                                className="btn" 
                                style={{ padding: '6px', fontSize: '10px', background: 'rgba(255,23,68,0.2)', border: 'none', color: '#ff1744' }}
                                onClick={() => updateLogoConfig('rightChest', { uploadedUrl: null })}
                              >
                                Clear
                              </button>
                            )}
                          </div>

                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginTop: '-2px', marginBottom: '4px' }}>
                            <label className="checkbox-card" style={{ padding: '4px 8px', margin: 0, fontSize: '11px', display: 'flex', alignItems: 'center', gap: '6px', background: 'rgba(255,255,255,0.02)', border: '1px solid var(--border-light)', borderRadius: '4px', cursor: 'pointer' }}>
                              <input 
                                type="checkbox" 
                                checked={activePanel.rightChestLogo?.lockAspectRatio ?? true}
                                onChange={(e) => updateLogoConfig('rightChest', { lockAspectRatio: e.target.checked })}
                              />
                              Lock Proportions
                            </label>
                          </div>

                          <div className="grid-2">
                            <div className="form-group" style={{ margin: 0 }}>
                              <label className="form-label" style={{ fontSize: '10px' }}>Width (in):</label>
                              <input 
                                type="number" 
                                step="0.2" 
                                className="form-input" 
                                value={activePanel.rightChestLogo?.width ?? 3.5} 
                                onChange={(e) => updateLogoConfig('rightChest', { width: parseFloat(e.target.value) || 0 })}
                                style={{ padding: '4px', fontSize: '11px' }}
                              />
                            </div>
                            <div className="form-group" style={{ margin: 0 }}>
                              <label className="form-label" style={{ fontSize: '10px' }}>Height (in):</label>
                              <input 
                                type="number" 
                                step="0.2" 
                                className="form-input" 
                                value={activePanel.rightChestLogo?.height ?? 3.5} 
                                onChange={(e) => updateLogoConfig('rightChest', { height: parseFloat(e.target.value) || 0 })}
                                style={{ padding: '4px', fontSize: '11px' }}
                              />
                            </div>
                          </div>

                          <div>
                            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '10px', color: 'var(--text-muted)' }}>
                              <span>Horizontal Pos (X) (in):</span>
                              <span>{activePanel.rightChestLogo?.xPos ?? (physicalWidth - 6.0)} in</span>
                            </div>
                            <input 
                              type="range" 
                              min="0" 
                              max={physicalWidth}
                              step="0.1"
                              value={activePanel.rightChestLogo?.xPos ?? (physicalWidth - 6.0)}
                              onChange={(e) => updateLogoConfig('rightChest', { xPos: parseFloat(e.target.value) })}
                            />
                          </div>

                          <div>
                            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '10px', color: 'var(--text-muted)' }}>
                              <span>Vertical Pos (Y) (in):</span>
                              <span>{activePanel.rightChestLogo?.yPos ?? 7.0} in</span>
                            </div>
                            <input 
                              type="range" 
                              min="0" 
                              max={physicalHeight}
                              step="0.1"
                              value={activePanel.rightChestLogo?.yPos ?? 7.0}
                              onChange={(e) => updateLogoConfig('rightChest', { yPos: parseFloat(e.target.value) })}
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Main Center Torso Sponsor Logo */}
                  <div style={{ background: 'rgba(255,255,255,0.02)', padding: '12px', borderRadius: '6px', border: '1px solid var(--border-light)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                      <span style={{ fontSize: '12px', fontWeight: 'bold' }}>Main Center Torso Sponsor Logo</span>
                      <label className="checkbox-card" style={{ padding: '2px 6px', margin: 0, fontSize: '11px' }}>
                        <input 
                          type="checkbox" 
                          checked={activePanel.torsoLogo?.enabled ?? false} 
                          onChange={(e) => updateLogoConfig('torso', { enabled: e.target.checked })}
                        />
                        Enable
                      </label>
                    </div>

                    {activePanel.torsoLogo?.enabled && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginTop: '8px' }}>
                        <div style={{ display: 'flex', gap: '8px' }}>
                          <label className="btn btn-secondary" style={{ flex: 1, padding: '6px', fontSize: '11px', cursor: 'pointer', textAlign: 'center' }}>
                            Import Logo Image
                            <input 
                              type="file" 
                              accept="image/*" 
                              onChange={(e) => handleLogoFileUpload('torso', e)} 
                              style={{ display: 'none' }} 
                            />
                          </label>
                          {activePanel.torsoLogo?.uploadedUrl && (
                            <button 
                              className="btn" 
                              style={{ padding: '6px', fontSize: '10px', background: 'rgba(255,23,68,0.2)', border: 'none', color: '#ff1744' }}
                              onClick={() => updateLogoConfig('torso', { uploadedUrl: null })}
                            >
                              Clear
                            </button>
                          )}
                        </div>

                        <div>
                          <label className="form-label" style={{ fontSize: '10px' }}>Text Logo (If no image):</label>
                          <input 
                            type="text" 
                            className="form-input" 
                            placeholder="e.g. SPONSOR NAME" 
                            value={activePanel.torsoLogo?.text || ''} 
                            onChange={(e) => updateLogoConfig('torso', { text: e.target.value })}
                            style={{ padding: '4px', fontSize: '11px' }}
                          />
                        </div>

                        <div className="grid-2">
                          <div className="form-group" style={{ margin: 0 }}>
                            <label className="form-label" style={{ fontSize: '10px' }}>Width (in):</label>
                            <input 
                              type="number" 
                              step="0.5" 
                              className="form-input" 
                              value={activePanel.torsoLogo?.width ?? 11.0} 
                              onChange={(e) => updateLogoConfig('torso', { width: parseFloat(e.target.value) || 0 })}
                              style={{ padding: '6px' }}
                            />
                          </div>
                          <div className="form-group" style={{ margin: 0 }}>
                            <label className="form-label" style={{ fontSize: '10px' }}>Height (in):</label>
                            <input 
                              type="number" 
                              step="0.5" 
                              className="form-input" 
                              value={activePanel.torsoLogo?.height ?? 4.0} 
                              onChange={(e) => updateLogoConfig('torso', { height: parseFloat(e.target.value) || 0 })}
                              style={{ padding: '6px' }}
                            />
                          </div>
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginTop: '-2px', marginBottom: '4px' }}>
                          <label className="checkbox-card" style={{ padding: '4px 8px', margin: 0, fontSize: '11px', display: 'flex', alignItems: 'center', gap: '6px', background: 'rgba(255,255,255,0.02)', border: '1px solid var(--border-light)', borderRadius: '4px', cursor: 'pointer' }}>
                            <input 
                              type="checkbox" 
                              checked={activePanel.torsoLogo?.lockAspectRatio ?? true}
                              onChange={(e) => updateLogoConfig('torso', { lockAspectRatio: e.target.checked })}
                            />
                            Lock Proportions
                          </label>
                        </div>

                        <div>
                          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11px', color: 'var(--text-muted)' }}>
                            <span>Horizontal Pos (X) (in):</span>
                            <span>{activePanel.torsoLogo?.xPos ?? 11.0} in</span>
                          </div>
                          <input 
                            type="range" 
                            min="0" 
                            max={physicalWidth}
                            step="0.1"
                            value={activePanel.torsoLogo?.xPos ?? 11.0}
                            onChange={(e) => updateLogoConfig('torso', { xPos: parseFloat(e.target.value) })}
                          />
                        </div>

                        <div>
                          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11px', color: 'var(--text-muted)' }}>
                            <span>Vertical Pos (Y) (in):</span>
                            <span>{activePanel.torsoLogo?.yPos ?? 16.0} in</span>
                          </div>
                          <input 
                            type="range" 
                            min="0" 
                            max={physicalHeight}
                            step="0.1"
                            value={activePanel.torsoLogo?.yPos ?? 16.0}
                            onChange={(e) => updateLogoConfig('torso', { yPos: parseFloat(e.target.value) })}
                          />
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Logo Label Tag (Front Panel Only) */}
                  {(activeTab === 'front' || activeTab === 'dual') && (
                    <div style={{ background: 'rgba(255,255,255,0.02)', padding: '12px', borderRadius: '6px', border: '1px solid var(--border-light)' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                        <div>
                          <span style={{ fontSize: '12px', fontWeight: 'bold' }}>Logo Label Tag</span>
                          <span style={{ fontSize: '10px', color: '#E4572E', marginLeft: '6px', fontWeight: '600' }}>(2.5" Left Margin, 3" Bottom Bleed)</span>
                        </div>
                        <label className="checkbox-card" style={{ padding: '2px 6px', margin: 0, fontSize: '11px' }}>
                          <input 
                            type="checkbox" 
                            checked={activePanel.bottomLeftLogo?.enabled ?? false} 
                            onChange={(e) => updateLogoConfig('bottomLeft', { enabled: e.target.checked })}
                          />
                          Enable
                        </label>
                      </div>

                      {activePanel.bottomLeftLogo?.enabled && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginTop: '8px' }}>
                          <div style={{ display: 'flex', gap: '8px' }}>
                            <label className="btn btn-secondary" style={{ flex: 1, padding: '6px', fontSize: '11px', cursor: 'pointer', textAlign: 'center' }}>
                              Import Logo Image
                              <input 
                                type="file" 
                                accept="image/*" 
                                onChange={(e) => handleLogoFileUpload('bottomLeft', e)} 
                                style={{ display: 'none' }} 
                              />
                            </label>
                            {activePanel.bottomLeftLogo?.uploadedUrl && (
                              <button 
                                className="btn" 
                                style={{ padding: '6px', fontSize: '10px', background: 'rgba(255,23,68,0.2)', border: 'none', color: '#ff1744' }}
                                onClick={() => updateLogoConfig('bottomLeft', { uploadedUrl: null })}
                              >
                                Clear
                              </button>
                            )}
                          </div>

                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: '-2px', marginBottom: '4px' }}>
                            <label className="checkbox-card" style={{ padding: '4px 8px', margin: 0, fontSize: '11px', display: 'flex', alignItems: 'center', gap: '6px', background: 'rgba(255,255,255,0.02)', border: '1px solid var(--border-light)', borderRadius: '4px', cursor: 'pointer' }}>
                              <input 
                                type="checkbox" 
                                checked={activePanel.bottomLeftLogo?.lockAspectRatio ?? true} 
                                onChange={(e) => updateLogoConfig('bottomLeft', { lockAspectRatio: e.target.checked })}
                              />
                              Lock Proportions
                            </label>
                            <button
                              type="button"
                              className="btn btn-secondary"
                              style={{ padding: '3px 8px', fontSize: '10px', color: '#E4572E' }}
                              onClick={() => {
                                const tagW = activePanel.bottomLeftLogo?.width ?? 2.0;
                                const tagH = activePanel.bottomLeftLogo?.height ?? 2.0;
                                updateLogoConfig('bottomLeft', { 
                                  width: 2.0, 
                                  height: 2.0, 
                                  xPos: 2.5 + tagW / 2, 
                                  yPos: physicalHeight - 3.0 - tagH / 2 
                                });
                              }}
                              title="Reset placement to 2.5 in Left margin and 3.0 in Bottom bleed"
                            >
                              Reset Position (2.5" L, 3" B)
                            </button>
                          </div>

                          <div className="grid-2">
                            <div className="form-group" style={{ margin: 0 }}>
                              <label className="form-label" style={{ fontSize: '10px' }}>Width (in) [1.0" - 2.5"]: </label>
                              <input 
                                type="number" 
                                step="0.1" 
                                min="1.0"
                                max="2.5"
                                className="form-input" 
                                value={activePanel.bottomLeftLogo?.width ?? 2.0} 
                                onChange={(e) => {
                                  const val = Math.min(2.5, Math.max(1.0, parseFloat(e.target.value) || 1.0));
                                  const updates: Partial<LogoConfig> = { width: val };
                                  if (activePanel.bottomLeftLogo?.lockAspectRatio) {
                                    updates.height = val;
                                  }
                                  updateLogoConfig('bottomLeft', updates);
                                }}
                                style={{ padding: '4px', fontSize: '11px' }}
                              />
                            </div>
                            <div className="form-group" style={{ margin: 0 }}>
                              <label className="form-label" style={{ fontSize: '10px' }}>Height (in) [1.0" - 2.5"]: </label>
                              <input 
                                type="number" 
                                step="0.1" 
                                min="1.0"
                                max="2.5"
                                className="form-input" 
                                value={activePanel.bottomLeftLogo?.height ?? 2.0} 
                                onChange={(e) => {
                                  const val = Math.min(2.5, Math.max(1.0, parseFloat(e.target.value) || 1.0));
                                  const updates: Partial<LogoConfig> = { height: val };
                                  if (activePanel.bottomLeftLogo?.lockAspectRatio) {
                                    updates.width = val;
                                  }
                                  updateLogoConfig('bottomLeft', updates);
                                }}
                                style={{ padding: '4px', fontSize: '11px' }}
                              />
                            </div>
                          </div>

                          <div>
                            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '10px', color: 'var(--text-muted)' }}>
                              <span>Horizontal Pos (X): Left Margin {((activePanel.bottomLeftLogo?.xPos ?? 3.5) - ((activePanel.bottomLeftLogo?.width ?? 2.0) / 2)).toFixed(1)}"</span>
                              <span>Center: {(activePanel.bottomLeftLogo?.xPos ?? 3.5).toFixed(1)}"</span>
                            </div>
                            <input 
                              type="range" 
                              min="0" 
                              max={physicalWidth}
                              step="0.1"
                              value={activePanel.bottomLeftLogo?.xPos ?? 3.5}
                              onChange={(e) => updateLogoConfig('bottomLeft', { xPos: parseFloat(e.target.value) })}
                            />
                          </div>

                          <div>
                            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '10px', color: 'var(--text-muted)' }}>
                              <span>Vertical Pos (Y): Bottom Margin {(physicalHeight - (activePanel.bottomLeftLogo?.yPos ?? (physicalHeight - 4.0)) - ((activePanel.bottomLeftLogo?.height ?? 2.0) / 2)).toFixed(1)}"</span>
                              <span>Center: {(activePanel.bottomLeftLogo?.yPos ?? (physicalHeight - 4.0)).toFixed(1)}"</span>
                            </div>
                            <input 
                              type="range" 
                              min="0" 
                              max={physicalHeight}
                              step="0.1"
                              value={activePanel.bottomLeftLogo?.yPos ?? (physicalHeight - 4.0)}
                              onChange={(e) => updateLogoConfig('bottomLeft', { yPos: parseFloat(e.target.value) })}
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>


              {/* 4. Size Tag Sub-Tab */}

                <div style={{ display: overlaySubTab === "sizeTag" ? "block" : "none", paddingBottom: "8px" }}>
                  <span style={{ fontWeight: 'bold', fontSize: '13px', display: 'block', marginBottom: '12px' }}>Size Tag Overlay (Top Left)</span>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <label className="checkbox-card" style={{ padding: '4px 8px', margin: 0, fontSize: '12px' }}>
                        <input 
                          type="checkbox" 
                          checked={activePanel.sizeTagConfig?.enabled ?? true}
                          onChange={(e) => updateTextConfig('sizeTag', { enabled: e.target.checked })}
                        />
                        Enable Size Tag Overlay
                      </label>
                    </div>

                    {true && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                        <div className="form-group" style={{ margin: 0 }}>
                          <label className="form-label" style={{ fontSize: '11px' }}>Font Family:</label>
                          <select 
                            className="form-select" 
                            value={activePanel.sizeTagConfig?.fontFamily || 'OldSport02AthleticNcv-E0gj'}
                            onChange={(e) => updateTextConfig('sizeTag', { fontFamily: e.target.value })}
                            style={{ padding: '6px' }}
                          >
                            <optgroup label="Default Studio Fonts">
                              <option value="OldSport02AthleticNcv-E0gj">Old Sport Athletic (Default)</option>
                              <option value="OldSport01CollegeNcv-aeGm">Old Sport College</option>
                              <option value="Jersey M54">Jersey M54</option>
                              <option value="Barcelona_2013_HD">Barcelona 2013 HD</option>
                              <option value="Pop Warner">Pop Warner</option>
                              <option value="Calligraphy">Calligraphy Script</option>
                              <option value="Eaglore 2">Eaglore 2</option>
                              <option value="Khand-Bold">Khand Bold</option>
                              <option value="Khand-SemiBold">Khand SemiBold</option>
                              <option value="fhf">FHF Sport</option>
                            </optgroup>
                            <optgroup label="System Fonts">
                              <option value="Impact">Impact (Bold Athletic)</option>
                              <option value="Arial">Arial Bold</option>
                              <option value="Trebuchet MS">Trebuchet (Modern Sans)</option>
                              <option value="Times New Roman">Times (Classic Serif)</option>
                            </optgroup>
                            {customFonts.length > 0 && (
                              <optgroup label="Custom Uploaded Fonts">
                                {customFonts.map(font => (
                                  <option key={font.name} value={font.name}>{font.name}</option>
                                ))}
                              </optgroup>
                            )}
                          </select>
                        </div>
                        <div className="form-row">
                          <div className="form-group" style={{ margin: 0 }}>
                            <label className="form-label" style={{ fontSize: '11px' }}>Font Size (pt):</label>
                            <input 
                              type="number" 
                              className="form-input" 
                              value={activePanel.sizeTagConfig?.fontSize ?? 34}
                              onChange={(e) => updateTextConfig('sizeTag', { fontSize: parseInt(e.target.value) || 20 })}
                              style={{ padding: '6px' }}
                            />
                          </div>
                          <div className="form-group" style={{ margin: 0 }}>
                            <label className="form-label" style={{ fontSize: '11px' }}>Stroke Width:</label>
                            <input 
                              type="number" 
                              className="form-input" 
                              value={activePanel.sizeTagConfig?.strokeWidth ?? 3}
                              onChange={(e) => updateTextConfig('sizeTag', { strokeWidth: parseInt(e.target.value) || 0 })}
                              style={{ padding: '6px' }}
                            />
                          </div>
                        </div>

                        <div className="form-row">
                          <div className="form-group" style={{ margin: 0, flex: 1 }}>
                            <label className="form-label" style={{ fontSize: '11px' }}>Text Color:</label>
                            <input 
                              type="color" 
                              value={activePanel.sizeTagConfig?.color || '#ff1744'}
                              onChange={(e) => updateTextConfig('sizeTag', { color: e.target.value })}
                              style={{ border: 'none', background: 'none', width: '100%', height: '30px', cursor: 'pointer' }}
                            />
                          </div>
                          <div className="form-group" style={{ margin: 0, flex: 1 }}>
                            <label className="form-label" style={{ fontSize: '11px' }}>Stroke Color:</label>
                            <input 
                              type="color" 
                              value={activePanel.sizeTagConfig?.strokeColor || '#ffffff'}
                              onChange={(e) => updateTextConfig('sizeTag', { strokeColor: e.target.value })}
                              style={{ border: 'none', background: 'none', width: '100%', height: '30px', cursor: 'pointer' }}
                            />
                          </div>
                        </div>
                      </div>
              )}
              </div>
              </div>

              {/* Panel Outline Specification (Bottom of Text Layer Editor — 2px Black Stroke on Front, Back & Sleeves) */}
              <div style={{
                background: (panelOutlineConf.enabled ?? true) ? '#F8FAFC' : '#F9FAFB',
                border: (panelOutlineConf.enabled ?? true) ? '1.5px solid #1E293B' : '1px solid #E5E7EB',
                borderRadius: '8px',
                padding: '7px 10px',
                marginTop: '12px',
                transition: 'all 0.15s ease'
              }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <span style={{
                      width: '13px',
                      height: '13px',
                      borderRadius: '3px',
                      border: `2px solid ${panelOutlineConf.color || '#000000'}`,
                      background: '#FFFFFF',
                      display: 'inline-block',
                      flexShrink: 0
                    }} />
                    <div>
                      <div style={{ fontSize: '11px', fontWeight: '800', color: '#111827', lineHeight: 1.15 }}>
                        Panel Outline (All Panels)
                      </div>
                      <div style={{ fontSize: '9.5px', color: '#6B7280', fontWeight: '600' }}>
                        {(panelOutlineConf.enabled ?? true)
                          ? `${panelOutlineConf.widthPx ?? 2} px • ${panelOutlineConf.color || '#000000'} on Front, Back & Sleeves`
                          : 'OFF — no panel cut border'}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleTogglePanelOutline}
                    style={{
                      padding: '3px 9px',
                      fontSize: '10px',
                      fontWeight: '800',
                      borderRadius: '5px',
                      border: 'none',
                      background: (panelOutlineConf.enabled ?? true) ? '#111827' : '#E5E7EB',
                      color: (panelOutlineConf.enabled ?? true) ? '#FFFFFF' : '#4B5563',
                      cursor: 'pointer',
                      flexShrink: 0
                    }}
                  >
                    {(panelOutlineConf.enabled ?? true) ? 'ON' : 'OFF'}
                  </button>
                </div>

                {(panelOutlineConf.enabled ?? true) && (
                  <div style={{ marginTop: '7px', paddingTop: '7px', borderTop: '1px dashed #CBD5E1', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px', flexWrap: 'wrap' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                      <span style={{ fontSize: '10px', fontWeight: '700', color: '#4B5563' }}>Stroke:</span>
                      <input
                        type="number"
                        min="0.5"
                        max="10"
                        step="0.5"
                        value={panelOutlineConf.widthPx ?? 2}
                        onChange={(e) => updatePanelOutline({ widthPx: Math.max(0.5, parseFloat(e.target.value) || 2) })}
                        style={{ width: '44px', padding: '2px 5px', fontSize: '10.5px', fontWeight: '700', borderRadius: '4px', border: '1px solid #D1D5DB', background: '#FFFFFF', color: '#111827' }}
                      />
                      <span style={{ fontSize: '10px', color: '#6B7280', fontWeight: '700' }}>px</span>
                      <div style={{ display: 'flex', gap: '2px', marginLeft: '2px' }}>
                        {[1, 2, 3].map(px => (
                          <button
                            key={px}
                            type="button"
                            onClick={() => updatePanelOutline({ widthPx: px })}
                            style={{
                              padding: '2px 5px',
                              fontSize: '9px',
                              fontWeight: '800',
                              borderRadius: '4px',
                              border: (panelOutlineConf.widthPx ?? 2) === px ? '1px solid #E4572E' : '1px solid #D1D5DB',
                              background: (panelOutlineConf.widthPx ?? 2) === px ? '#FFF5F2' : '#FFFFFF',
                              color: (panelOutlineConf.widthPx ?? 2) === px ? '#E4572E' : '#374151',
                              cursor: 'pointer'
                            }}
                          >
                            {px}px
                          </button>
                        ))}
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                      <span style={{ fontSize: '10px', fontWeight: '700', color: '#4B5563' }}>Color:</span>
                      <input
                        type="color"
                        value={panelOutlineConf.color || '#000000'}
                        onChange={(e) => updatePanelOutline({ color: e.target.value })}
                        style={{ width: '22px', height: '20px', padding: '0', border: '1px solid #D1D5DB', borderRadius: '4px', cursor: 'pointer', background: 'transparent' }}
                        title="Panel outline stroke color"
                      />
                      <button
                        type="button"
                        onClick={() => updatePanelOutline({ color: '#000000', widthPx: 2 })}
                        style={{ padding: '2px 6px', fontSize: '9px', fontWeight: '700', borderRadius: '4px', border: '1px solid #D1D5DB', background: '#FFFFFF', color: '#374151', cursor: 'pointer' }}
                        title="Reset to 2px Black"
                      >
                        Reset
                      </button>
                    </div>
                  </div>
                )}
              </div>

              </div>
              )}
        </div>

        {/* Step 3: Design Presets Manager Card */}
        <div className="glass-card" style={{ padding: '16px', background: '#FFFFFF', border: '1px solid #E8E4DE', borderRadius: '10px', boxShadow: '0 2px 6px rgba(0,0,0,0.03)' }}>
          <h3 
            style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', cursor: 'pointer', color: '#1F2937' }}
            onClick={() => toggleCollapse('presets')}
          >
            <span style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span style={{ fontSize: '16px' }}>💾</span> <span style={{ fontSize: '13px', fontWeight: '700' }}>Design Presets Manager</span>
            </span>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              {collapsed.presets ? <ChevronDown size={18} /> : <ChevronUp size={18} />}
            </div>
          </h3>
          {!collapsed.presets && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', marginTop: '16px' }}>
              <p style={{ fontSize: '11px', color: 'var(--text-muted)', marginBottom: '4px', lineHeight: '1.4' }}>
                Store up to <strong>3 custom presets</strong> on the cloud. Presets sync across all devices, remain active for <strong>3 days</strong>, and automatically vanish once expired.
              </p>

              {/* Save Input & Button */}
              <div style={{ display: 'flex', gap: '8px' }}>
                <input 
                  type="text" 
                  className="form-input" 
                  placeholder="Preset Name (e.g. Shirke Gold Kit)" 
                  value={newPresetName}
                  onChange={(e) => setNewPresetName(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') handleSavePreset(); }}
                  style={{ padding: '8px 10px', fontSize: '12px', flex: 1, borderRadius: '6px', border: '1px solid #CBD5E1' }}
                />
                <button 
                  className="btn btn-primary" 
                  onClick={handleSavePreset}
                  disabled={isSavingPreset}
                  style={{ padding: '8px 16px', fontSize: '12px', whiteSpace: 'nowrap', background: '#E4572E', color: '#FFFFFF', fontWeight: '700', borderRadius: '6px' }}
                >
                  {isSavingPreset ? 'Saving...' : 'Save'}
                </button>
              </div>

              {customPresets.length >= MAX_CLOUD_PRESETS && (
                <div style={{ fontSize: '10px', color: '#B45309', background: '#FEF3C7', border: '1px solid #FDE68A', padding: '5px 8px', borderRadius: '6px' }}>
                  ⚠️ Cloud capacity full ({MAX_CLOUD_PRESETS}/{MAX_CLOUD_PRESETS}). Saving a new preset will auto-replace your oldest preset.
                </div>
              )}

              {presetStatus && (
                <div style={{ padding: '6px 10px', borderRadius: '6px', background: '#ECFDF5', border: '1px solid #A7F3D0', color: '#047857', fontSize: '11px', fontWeight: '600' }}>
                  ✓ {presetStatus}
                </div>
              )}

              {/* Presets Tabs: My Saved Presets vs Factory Templates */}
              <div style={{ display: 'flex', borderBottom: '1px solid #E2E8F0', marginTop: '4px', gap: '4px' }}>
                <button
                  type="button"
                  onClick={() => setPresetTab('my')}
                  style={{
                    padding: '6px 12px',
                    fontSize: '11px',
                    fontWeight: presetTab === 'my' ? '700' : '500',
                    color: presetTab === 'my' ? '#E4572E' : '#64748B',
                    borderBottom: presetTab === 'my' ? '2px solid #E4572E' : '2px solid transparent',
                    background: 'none',
                    borderTop: 'none',
                    borderLeft: 'none',
                    borderRight: 'none',
                    cursor: 'pointer'
                  }}
                >
                  My Cloud Presets ({customPresets.length}/{MAX_CLOUD_PRESETS})
                </button>
                <button
                  type="button"
                  onClick={() => setPresetTab('factory')}
                  style={{
                    padding: '6px 12px',
                    fontSize: '11px',
                    fontWeight: presetTab === 'factory' ? '700' : '500',
                    color: presetTab === 'factory' ? '#E4572E' : '#64748B',
                    borderBottom: presetTab === 'factory' ? '2px solid #E4572E' : '2px solid transparent',
                    background: 'none',
                    borderTop: 'none',
                    borderLeft: 'none',
                    borderRight: 'none',
                    cursor: 'pointer'
                  }}
                >
                  Factory Templates ({FACTORY_PRESETS.length})
                </button>
              </div>

              {/* Tab 1: My Custom Presets */}
              {presetTab === 'my' && (
                <div>
                  {customPresets.length === 0 ? (
                    <div style={{ textAlign: 'center', padding: '16px 12px', background: '#FAF8F5', borderRadius: '8px', border: '1px dashed #CBD5E1', fontSize: '11px', color: '#64748B' }}>
                      <p style={{ fontWeight: '600', color: '#334155', marginBottom: '4px' }}>No saved presets yet</p>
                      <p>Type a name above and click <strong>Save</strong> to store your current jersey configuration (max 3, active for 3 days), or explore the <strong>Factory Templates</strong> tab.</p>
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', maxHeight: '180px', overflowY: 'auto' }}>
                      {customPresets.map((preset) => (
                        <div key={preset.id || preset.name} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 10px', background: '#FAF8F5', borderRadius: '6px', border: '1px solid #E8E4DE', fontSize: '11px' }}>
                          <div style={{ display: 'flex', flexDirection: 'column', overflow: 'hidden', marginRight: '8px' }}>
                            <span 
                              style={{ fontWeight: '700', cursor: 'pointer', color: '#171717', textOverflow: 'ellipsis', whiteSpace: 'nowrap', overflow: 'hidden' }}
                              onClick={() => handleLoadPreset(preset)}
                              title="Click to load"
                            >
                              {preset.name}
                            </span>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginTop: '2px' }}>
                              <span style={{ fontSize: '9px', fontWeight: '700', color: '#C2410C', background: '#FFF7ED', border: '1px solid #FFEDD5', borderRadius: '4px', padding: '1px 5px' }}>
                                ⏳ {formatTimeRemaining(preset.expiresAt, preset.createdAt)}
                              </span>
                              {preset.description && (
                                <span style={{ fontSize: '9px', color: '#94A3B8' }}>{preset.description}</span>
                              )}
                            </div>
                          </div>
                          <div style={{ display: 'flex', gap: '6px', flexShrink: 0 }}>
                            <button 
                              className="btn btn-secondary" 
                              style={{ padding: '4px 10px', fontSize: '10px', fontWeight: '700', background: '#FFFFFF', border: '1px solid #CBD5E1' }}
                              onClick={() => handleLoadPreset(preset)}
                            >
                              Load
                            </button>
                            <button 
                              className="btn" 
                              style={{ padding: '4px 8px', fontSize: '10px', background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.2)', color: '#DC2626' }}
                              onClick={() => handleDeletePreset(preset)}
                            >
                              ✕
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Tab 2: Factory Templates */}
              {presetTab === 'factory' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', maxHeight: '200px', overflowY: 'auto' }}>
                  {FACTORY_PRESETS.map((preset) => (
                    <div key={preset.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 10px', background: '#F8FAFC', borderRadius: '6px', border: '1px solid #E2E8F0', fontSize: '11px' }}>
                      <div style={{ display: 'flex', flexDirection: 'column', marginRight: '8px' }}>
                        <span style={{ fontWeight: '700', color: '#0F172A' }}>{preset.name}</span>
                        {preset.description && (
                          <span style={{ fontSize: '9px', color: '#64748B', lineHeight: '1.2', marginTop: '2px' }}>{preset.description}</span>
                        )}
                      </div>
                      <button 
                        className="btn btn-secondary" 
                        style={{ padding: '4px 10px', fontSize: '10px', fontWeight: '700', flexShrink: 0, background: '#FFFFFF', border: '1px solid #CBD5E1', color: '#E4572E' }}
                        onClick={() => handleLoadPreset(preset)}
                      >
                        Apply
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {/* Utility Actions: Export / Import JSON */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: '8px', borderTop: '1px solid #F1F5F9', fontSize: '10px', color: '#64748B' }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                  ☁️ IndexedDB + Cloud Sync
                </span>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <button
                    type="button"
                    onClick={handleExportJSON}
                    style={{ background: 'none', border: 'none', color: '#2563EB', cursor: 'pointer', fontSize: '10px', fontWeight: '600', padding: 0 }}
                  >
                    Export JSON
                  </button>
                  <span>•</span>
                  <button
                    type="button"
                    onClick={() => jsonFileInputRef.current?.click()}
                    style={{ background: 'none', border: 'none', color: '#2563EB', cursor: 'pointer', fontSize: '10px', fontWeight: '600', padding: 0 }}
                  >
                    Import JSON
                  </button>
                  <input 
                    type="file" 
                    ref={jsonFileInputRef} 
                    accept=".json" 
                    style={{ display: 'none' }} 
                    onChange={handleImportJSON} 
                  />
                </div>
              </div>
            </div>
          )}
        </div>








        {/* Custom Guidelines Card */}
        <div className="glass-card" style={{ padding: '16px', background: '#FFFFFF', border: '1px solid #E8E4DE', borderRadius: '10px', boxShadow: '0 2px 6px rgba(0,0,0,0.03)' }}>
          <h3 
            style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', cursor: 'pointer', color: '#1F2937', marginBottom: collapsed.guidelines ? 0 : '16px' }}
            onClick={() => toggleCollapse('guidelines')}
          >
            <span style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span style={{ fontSize: '16px' }}>📏</span> <span style={{ fontSize: '13px', fontWeight: '700' }}>Custom Guidelines ({RULER_UNITS[rulerUnit]?.label || 'Inches'})</span>
            </span>
            {collapsed.guidelines ? <ChevronDown size={18} /> : <ChevronUp size={18} />}
          </h3>

          {!collapsed.guidelines && (
            <div>
              <p style={{ fontSize: '11px', color: 'var(--text-muted)', marginBottom: '12px' }}>
                Add horizontal or vertical guidelines at custom positions. Guidelines are saved per panel.
              </p>

              {/* Photoshop Unit Selector */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', marginBottom: '12px', padding: '8px 12px', background: '#F8FAFC', borderRadius: '8px', border: '1px solid #E2E8F0' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <span style={{ fontSize: '14px' }}>📐</span>
                  <span style={{ fontSize: '11px', fontWeight: '700', color: '#334155' }}>Unit System:</span>
                </div>
                <select 
                  className="form-select" 
                  style={{ width: '160px', padding: '4px 8px', fontSize: '11px', fontWeight: '700', color: '#0F172A', background: '#FFFFFF', border: '1px solid #CBD5E1', borderRadius: '6px', cursor: 'pointer' }}
                  value={rulerUnit}
                  onChange={(e) => handleSetRulerUnit(e.target.value as RulerUnit)}
                >
                  <option value="in">Inches (in)</option>
                  <option value="mm">Millimeters (mm)</option>
                  <option value="cm">Centimeters (cm)</option>
                  <option value="pt">Points (pt)</option>
                  <option value="ft">Feet (ft)</option>
                </select>
              </div>

              <div style={{ display: 'flex', gap: '8px', marginBottom: '16px' }}>
                <select 
                  className="form-select" 
                  style={{ width: '115px', padding: '6px', fontWeight: '600' }}
                  value={newGuideType}
                  onChange={(e) => setNewGuideType(e.target.value as any)}
                >
                  <option value="vertical">Vertical</option>
                  <option value="horizontal">Horizontal</option>
                </select>
                <div style={{ position: 'relative', flexGrow: 1 }}>
                  <input 
                    type="number" 
                    step={RULER_UNITS[rulerUnit]?.inputStep || 0.1}
                    min="0"
                    className="form-input" 
                    placeholder={`Position (${RULER_UNITS[rulerUnit]?.symbol || 'in'})`} 
                    style={{ padding: '6px 36px 6px 8px', width: '100%' }}
                    value={newGuideValue}
                    onChange={(e) => setNewGuideValue(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        document.getElementById('fn-add-guide-btn')?.click();
                      }
                    }}
                  />
                  <span style={{ position: 'absolute', right: '10px', top: '50%', transform: 'translateY(-50%)', fontSize: '11px', fontWeight: '700', color: '#94A3B8', pointerEvents: 'none' }}>
                    {RULER_UNITS[rulerUnit]?.symbol}
                  </span>
                </div>
                <button 
                  id="fn-add-guide-btn"
                  className="btn btn-primary" 
                  style={{ padding: '6px 14px', fontSize: '12px', fontWeight: '700' }}
                  onClick={() => {
                    const rawVal = parseFloat(newGuideValue);
                    const unitCfg = RULER_UNITS[rulerUnit] || RULER_UNITS['in'];
                    if (isNaN(rawVal) || rawVal < 0) {
                      alert(`Please enter a valid position in ${unitCfg.label}.`);
                      return;
                    }
                    const valInches = Number(unitCfg.toInches(rawVal).toFixed(4));
                    const maxInches = newGuideType === 'vertical' ? physicalWidth : physicalHeight;
                    if (valInches > maxInches) {
                      const maxInUnit = unitCfg.fromInches(maxInches);
                      alert(`Position exceeds panel boundary (${unitCfg.format(maxInUnit)}).`);
                      return;
                    }

                    // Add to active panel guidelines
                    const currentGuides = activePanel.guidelines || { vertical: [], horizontal: [] };
                    const list = newGuideType === 'vertical' 
                      ? [...(currentGuides.vertical || [])] 
                      : [...(currentGuides.horizontal || [])];
                    
                    if (list.some(existing => Math.abs(existing - valInches) < 0.001)) {
                      alert("This guideline already exists.");
                      return;
                    }

                    // Sort numerically
                    list.push(valInches);
                    list.sort((a, b) => a - b);

                    updateActivePanel({
                      guidelines: {
                        vertical: newGuideType === 'vertical' ? list : (currentGuides.vertical || []),
                        horizontal: newGuideType === 'horizontal' ? list : (currentGuides.horizontal || [])
                      }
                    });
                    setNewGuideValue("");
                  }}
                >
                  + Add
                </button>
              </div>

              {/* List of active guidelines */}
              {((activePanel.guidelines?.vertical?.length || 0) > 0 || (activePanel.guidelines?.horizontal?.length || 0) > 0) ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  <div style={{ borderTop: '1px solid #E8E4DE', paddingTop: '10px' }}>
                    <p style={{ fontSize: '11px', fontWeight: 'bold', marginBottom: '6px', color: 'var(--text-muted)' }}>
                      Active Guides ({activePanel.title}):
                    </p>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', maxHeight: '200px', overflowY: 'auto' }}>
                      {/* Vertical Guides */}
                      {(activePanel.guidelines?.vertical || []).map((val, idx) => {
                        const unitCfg = RULER_UNITS[rulerUnit] || RULER_UNITS['in'];
                        const inUnit = unitCfg.fromInches(val);
                        const formatted = unitCfg.format(inUnit);
                        return (
                          <div key={`v-${idx}`} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '6px 10px', background: '#FAF8F5', borderRadius: '6px', border: '1px solid #E8E4DE', fontSize: '11px' }}>
                            <div>
                              <span style={{ color: '#171717', fontWeight: '700' }}>Vertical: {formatted}</span>
                              {rulerUnit !== 'in' && (
                                <span style={{ color: '#64748B', fontSize: '10px', marginLeft: '6px' }}>({val.toFixed(2)}")</span>
                              )}
                            </div>
                            <button 
                              className="btn" 
                              style={{ padding: '2px 6px', fontSize: '9px', background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.2)', color: '#DC2626', cursor: 'pointer' }}
                              onClick={() => {
                                const currentGuides = activePanel.guidelines || { vertical: [], horizontal: [] };
                                updateActivePanel({
                                  guidelines: {
                                    vertical: (currentGuides.vertical || []).filter(v => v !== val),
                                    horizontal: currentGuides.horizontal || []
                                  }
                                });
                              }}
                            >
                              Delete
                            </button>
                          </div>
                        );
                      })}

                      {/* Horizontal Guides */}
                      {(activePanel.guidelines?.horizontal || []).map((val, idx) => {
                        const unitCfg = RULER_UNITS[rulerUnit] || RULER_UNITS['in'];
                        const inUnit = unitCfg.fromInches(val);
                        const formatted = unitCfg.format(inUnit);
                        return (
                          <div key={`h-${idx}`} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '6px 10px', background: '#FAF8F5', borderRadius: '6px', border: '1px solid #E8E4DE', fontSize: '11px' }}>
                            <div>
                              <span style={{ color: '#171717', fontWeight: '700' }}>Horizontal: {formatted}</span>
                              {rulerUnit !== 'in' && (
                                <span style={{ color: '#64748B', fontSize: '10px', marginLeft: '6px' }}>({val.toFixed(2)}")</span>
                              )}
                            </div>
                            <button 
                              className="btn" 
                              style={{ padding: '2px 6px', fontSize: '9px', background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.2)', color: '#DC2626', cursor: 'pointer' }}
                              onClick={() => {
                                const currentGuides = activePanel.guidelines || { vertical: [], horizontal: [] };
                                updateActivePanel({
                                  guidelines: {
                                    vertical: currentGuides.vertical || [],
                                    horizontal: (currentGuides.horizontal || []).filter(h => h !== val)
                                  }
                                });
                              }}
                            >
                              Delete
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                  <button 
                    className="btn btn-secondary" 
                    style={{ padding: '6px', fontSize: '11px', width: '100%', marginTop: '6px' }}
                    onClick={() => {
                      updateActivePanel({
                        guidelines: { vertical: [], horizontal: [] }
                      });
                    }}
                  >
                    Clear All Guides
                  </button>
                </div>
              ) : (
                <p style={{ fontSize: '11px', color: 'var(--text-muted)', fontStyle: 'italic', textAlign: 'center', margin: '8px 0' }}>
                  No custom guidelines defined for this panel.
                </p>
              )}
            </div>
          )}
        </div>

        {/* Custom Font Upload Card */}
        <div className="glass-card" style={{ padding: '16px', background: '#FFFFFF', border: '1px solid #E8E4DE', borderRadius: '10px', boxShadow: '0 2px 6px rgba(0,0,0,0.03)' }}>
          <h3 
            style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', cursor: 'pointer', color: '#1F2937', marginBottom: collapsed.fonts ? 0 : '16px' }}
            onClick={() => toggleCollapse('fonts')}
          >
            <span style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span style={{ fontSize: '16px' }}>🔤</span> <span style={{ fontSize: '13px', fontWeight: '700' }}>Custom Font Registry</span>
            </span>
            {collapsed.fonts ? <ChevronDown size={18} /> : <ChevronUp size={18} />}
          </h3>


          {!collapsed.fonts && (
            <div>
              <p style={{ fontSize: '11px', color: 'var(--text-muted)', marginBottom: '12px' }}>
                Upload custom OpenType (.otf), TrueType (.ttf) or Web (.woff/.woff2) fonts to use for player names and numbers. Font styles will load into the canvas and export automatically.
              </p>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <input 
                  type="file" 
                  accept=".otf,.OTF,.ttf,.TTF,.woff,.WOFF,.woff2,.WOFF2,font/otf,font/ttf,font/woff,font/woff2,font/sfnt,application/x-font-ttf,application/x-font-opentype,application/x-font-truetype,application/font-woff,application/font-woff2" 
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (file) {
                      try {
                        const newFont = await processAndRegisterUploadedFont(file);
                        const filtered = customFonts.filter(f => f.name !== newFont.name);
                        const updated = [...filtered, newFont];
                        setCustomFonts(updated);
                        try {
                          localStorage.setItem('teedex_custom_fonts', JSON.stringify(updated));
                        } catch (storageErr) {
                          console.warn('Could not persist custom font to localStorage (quota):', storageErr);
                        }
                        window.dispatchEvent(new Event('storage-preference-changed'));
                        setPrefTrigger(prev => prev + 1);

                        // Auto-assign to current text layer if active
                        const activeLayer = activeTextLayer || (activePanel.nameConfig?.enabled ? 'name' : activePanel.numberConfig?.enabled ? 'number' : null);
                        if (activeLayer === 'name' && activePanel.nameConfig) {
                          updateTextConfig('name', { fontFamily: newFont.name });
                        } else if (activeLayer === 'number' && activePanel.numberConfig) {
                          updateTextConfig('number', { fontFamily: newFont.name });
                        }
                        toast.success(`Font "${newFont.name}" uploaded & applied successfully!`);
                      } catch (err: any) {
                        console.error("Failed to register font:", err);
                        alert(`Could not load font file "${file.name}": ${err?.message || 'Invalid format'}\n\nPlease verify it is a valid OTF, TTF, or WOFF file.`);
                      } finally {
                        e.target.value = '';
                      }
                    }
                  }} 
                  style={{ display: 'none' }} 
                  id="font-uploader-input"
                />
                <label htmlFor="font-uploader-input" className="btn btn-secondary" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', cursor: 'pointer', padding: '8px' }}>
                  <Upload size={14} /> Upload Font File (.otf, .ttf, .woff)
                </label>
                
                {customFonts.length > 0 && (
                  <div style={{ marginTop: '10px' }}>
                    <p style={{ fontSize: '12px', fontWeight: 'bold', marginBottom: '6px' }}>Loaded Custom Fonts:</p>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', maxHeight: '120px', overflowY: 'auto' }}>
                      {customFonts.map((font, idx) => (
                        <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '6px', background: 'rgba(255,255,255,0.03)', borderRadius: '4px', border: '1px solid var(--border-light)', fontSize: '11px' }}>
                          <span style={{ fontFamily: font.name, fontWeight: 'bold' }}>{font.name}</span>
                          <button 
                            className="btn" 
                            style={{ padding: '2px 6px', fontSize: '9px', background: 'rgba(255,23,68,0.2)', border: 'none', color: '#ff1744', cursor: 'pointer' }}
                            onClick={() => {
                              const updated = customFonts.filter(f => f.name !== font.name);
                              setCustomFonts(updated);
                              localStorage.setItem('teedex_custom_fonts', JSON.stringify(updated));
                            }}
                          >
                            Delete
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
        </>
      )}
    </div>
    </div>


      {/* 5. COREL STATUS BAR */}
      <StatusBar
        activeTool={activeTool}
        cursorPos={cursorPos}
        activeTab={activeTab}
        physicalWidth={physicalWidth}
        physicalHeight={physicalHeight}
        zoom={zoom}
        lockGuidelines={lockGuidelines}
        onToggleLockGuidelines={handleToggleLockGuidelines}
      />

      {/* 6. SHORTCUTS HELP MODAL */}
      {showShortcutsModal && (
        <ShortcutsModal onClose={() => setShowShortcutsModal(false)} />
      )}

      {/* 7. PHOTOSHOP-STYLE GRADIENT EDITOR MODAL */}
      <GradientEditorModal
        isOpen={isGradientModalOpen}
        onClose={() => setIsGradientModalOpen(false)}
        initialStops={
          (() => {
            if (gradientModalTarget.startsWith('name-stroke-')) {
              const idx = parseInt(gradientModalTarget.replace('name-stroke-', ''), 10);
              const strokes = getEffectiveStrokes(activePanel.nameConfig);
              const s = strokes[idx];
              return (s?.gradientStops && s.gradientStops.length >= 2) ? s.gradientStops : [s?.gradientColor1 || '#00e5ff', s?.gradientColor2 || '#ff0055'];
            }
            if (gradientModalTarget.startsWith('number-stroke-')) {
              const idx = parseInt(gradientModalTarget.replace('number-stroke-', ''), 10);
              const strokes = getEffectiveStrokes(activePanel.numberConfig);
              const s = strokes[idx];
              return (s?.gradientStops && s.gradientStops.length >= 2) ? s.gradientStops : [s?.gradientColor1 || '#00e5ff', s?.gradientColor2 || '#ff0055'];
            }
            const currentConfig = gradientModalTarget === 'name' ? activePanel.nameConfig : activePanel.numberConfig;
            return currentConfig?.gradientStops && currentConfig.gradientStops.length >= 2
              ? currentConfig.gradientStops
              : [currentConfig?.gradientColor1 || '#00e5ff', currentConfig?.gradientColor2 || '#7c3aed'];
          })()
        }
        initialDirection={
          (() => {
            if (gradientModalTarget.startsWith('name-stroke-')) {
              const idx = parseInt(gradientModalTarget.replace('name-stroke-', ''), 10);
              const strokes = getEffectiveStrokes(activePanel.nameConfig);
              return strokes[idx]?.gradientDirection || 'vertical';
            }
            if (gradientModalTarget.startsWith('number-stroke-')) {
              const idx = parseInt(gradientModalTarget.replace('number-stroke-', ''), 10);
              const strokes = getEffectiveStrokes(activePanel.numberConfig);
              return strokes[idx]?.gradientDirection || 'vertical';
            }
            return (gradientModalTarget === 'name' ? activePanel.nameConfig?.gradientDirection : activePanel.numberConfig?.gradientDirection) || 'vertical';
          })()
        }
        title={`Photoshop Gradient Editor (${
          gradientModalTarget.includes('stroke')
            ? (gradientModalTarget.startsWith('name') ? 'Player Name Stroke' : 'Player Number Stroke')
            : gradientModalTarget === 'name'
            ? 'Player Name Fill'
            : gradientModalTarget === 'number'
            ? 'Player Number Fill'
            : 'Color Palette'
        })`}
        onApply={(stops, dir) => {
          if (gradientModalTarget.startsWith('name-stroke-')) {
            const idx = parseInt(gradientModalTarget.replace('name-stroke-', ''), 10);
            if (idx === 0) {
              updateTextConfig('name', {
                strokeType: 'gradient',
                strokeGradientStops: stops,
                strokeGradientColor1: stops[0],
                strokeGradientColor2: stops[stops.length - 1],
                strokeGradientDirection: dir
              });
            } else if (idx > 0) {
              const currentExtra = [...(activePanel.nameConfig.extraStrokes || [])];
              if (currentExtra[idx - 1]) {
                currentExtra[idx - 1] = {
                  ...currentExtra[idx - 1],
                  type: 'gradient',
                  gradientStops: stops,
                  gradientColor1: stops[0],
                  gradientColor2: stops[stops.length - 1],
                  gradientDirection: dir
                };
                updateTextConfig('name', { extraStrokes: currentExtra });
              }
            }
            toast.success(`Applied gradient to Name Stroke #${idx + 1}`);
          } else if (gradientModalTarget.startsWith('number-stroke-')) {
            const idx = parseInt(gradientModalTarget.replace('number-stroke-', ''), 10);
            if (idx === 0) {
              updateTextConfig('number', {
                strokeType: 'gradient',
                strokeGradientStops: stops,
                strokeGradientColor1: stops[0],
                strokeGradientColor2: stops[stops.length - 1],
                strokeGradientDirection: dir
              });
            } else if (idx > 0) {
              const currentExtra = [...(activePanel.numberConfig.extraStrokes || [])];
              if (currentExtra[idx - 1]) {
                currentExtra[idx - 1] = {
                  ...currentExtra[idx - 1],
                  type: 'gradient',
                  gradientStops: stops,
                  gradientColor1: stops[0],
                  gradientColor2: stops[stops.length - 1],
                  gradientDirection: dir
                };
                updateTextConfig('number', { extraStrokes: currentExtra });
              }
            }
            toast.success(`Applied gradient to Number Stroke #${idx + 1}`);
          } else if (gradientModalTarget === 'name') {
            updateTextConfig('name', {
              fillType: 'gradient',
              gradientStops: stops,
              gradientColor1: stops[0],
              gradientColor2: stops[stops.length - 1],
              gradientDirection: dir
            });
            toast.success('Applied gradient to Player Name');
          } else if (gradientModalTarget === 'number') {
            updateTextConfig('number', {
              fillType: 'gradient',
              gradientStops: stops,
              gradientColor1: stops[0],
              gradientColor2: stops[stops.length - 1],
              gradientDirection: dir
            });
            toast.success('Applied gradient to Player Number');
          } else {
            const targetLayer: 'name' | 'number' = activeTextLayer || (activePanel.nameConfig?.enabled ? 'name' : 'number');
            updateTextConfig(targetLayer, {
              fillType: 'gradient',
              gradientStops: stops,
              gradientColor1: stops[0],
              gradientColor2: stops[stops.length - 1],
              gradientDirection: dir
            });
            toast.success(`Applied gradient to ${targetLayer === 'name' ? 'Player Name' : 'Player Number'}`);
          }
        }}
        onSaveToPalette={(stops, name) => {
          toast.success(`Saved "${name}" to Palette`);
        }}
        onResetToSolid={() => {
          if (gradientModalTarget.startsWith('name-stroke-')) {
            const idx = parseInt(gradientModalTarget.replace('name-stroke-', ''), 10);
            if (idx === 0) {
              updateTextConfig('name', { strokeType: 'solid' });
            } else if (idx > 0) {
              const currentExtra = [...(activePanel.nameConfig?.extraStrokes || [])];
              if (currentExtra[idx - 1]) {
                currentExtra[idx - 1] = {
                  ...currentExtra[idx - 1],
                  type: 'solid'
                };
                updateTextConfig('name', { extraStrokes: currentExtra });
              }
            }
            toast.success(`Switched Name Stroke #${idx + 1} to Solid Color`);
          } else if (gradientModalTarget.startsWith('number-stroke-')) {
            const idx = parseInt(gradientModalTarget.replace('number-stroke-', ''), 10);
            if (idx === 0) {
              updateTextConfig('number', { strokeType: 'solid' });
            } else if (idx > 0) {
              const currentExtra = [...(activePanel.numberConfig?.extraStrokes || [])];
              if (currentExtra[idx - 1]) {
                currentExtra[idx - 1] = {
                  ...currentExtra[idx - 1],
                  type: 'solid'
                };
                updateTextConfig('number', { extraStrokes: currentExtra });
              }
            }
            toast.success(`Switched Number Stroke #${idx + 1} to Solid Color`);
          } else if (gradientModalTarget === 'name') {
            updateTextConfig('name', { fillType: 'solid' });
            toast.success('Switched Player Name to Solid Color');
          } else if (gradientModalTarget === 'number') {
            updateTextConfig('number', { fillType: 'solid' });
            toast.success('Switched Player Number to Solid Color');
          } else {
            const targetLayer: 'name' | 'number' = activeTextLayer || (activePanel.nameConfig?.enabled ? 'name' : 'number');
            updateTextConfig(targetLayer, { fillType: 'solid' });
            toast.success(`Switched ${targetLayer === 'name' ? 'Player Name' : 'Player Number'} to Solid Color`);
          }
        }}
      />

      {/* 8. DOUBLE-CLICK TEXT SPECIFICATION EDITOR MODAL */}
      <TextSpecificationModal
        isOpen={textEditorModal.isOpen}
        onClose={() => setTextEditorModal(prev => ({ ...prev, isOpen: false }))}
        targetLayer={textEditorModal.targetLayer}
        panelKey={textEditorModal.panelKey}
        config={
          ((designConfig[textEditorModal.panelKey as keyof ArtDesignConfig] || activePanel) as PanelConfig)[
            textEditorModal.targetLayer === 'name' ? 'nameConfig' : 'numberConfig'
          ]
        }
        onUpdate={(fields) => {
          const configKey = textEditorModal.targetLayer === 'name' ? 'nameConfig' : 'numberConfig';
          const targetTab = textEditorModal.panelKey;
          const currentPanel = (designConfig[targetTab as keyof ArtDesignConfig] || activePanel) as PanelConfig;
          const currentTextConf = currentPanel[configKey];
          undoableConfigChange({
            ...designConfig,
            [targetTab]: {
              ...currentPanel,
              [configKey]: {
                ...currentTextConf,
                ...fields
              }
            }
          });
        }}
        onOpenGradientEditor={() => {
          setGradientModalTarget(textEditorModal.targetLayer);
          setIsGradientModalOpen(true);
        }}
        customFonts={customFonts}
        onUndo={handleUndo}
      />

      {/* 9. TRIPLE-CLICK ARTBOARD FILL COLOR & GRADIENTS MODAL */}
      <ArtboardFillModal
        isOpen={artboardFillModal.isOpen}
        panelKey={artboardFillModal.panelKey}
        designConfig={designConfig}
        onUpdatePanel={(pKey, updates) => {
          const currentP = (designConfig[pKey as keyof ArtDesignConfig] || activePanel) as PanelConfig;
          undoableConfigChange({
            ...designConfig,
            [pKey]: {
              ...currentP,
              ...updates
            }
          });
        }}
        onApplyAllPanels={(updates) => {
          undoableConfigChange({
            ...designConfig,
            front: { ...designConfig.front, ...updates },
            back: { ...designConfig.back, ...updates },
            sleeveLeft: { ...designConfig.sleeveLeft, ...updates },
            sleeveRight: { ...designConfig.sleeveRight, ...updates }
          });
        }}
        onUpdateSleeveStripe={(updates) => {
          updateTrimConfig('sleeveStripe', updates);
        }}
        onApplyFullJerseyPreset={(config) => {
          undoableConfigChange({
            ...designConfig,
            front: { ...designConfig.front, ...config.panelUpdates },
            back: { ...designConfig.back, ...config.panelUpdates },
            sleeveLeft: { ...designConfig.sleeveLeft, ...config.panelUpdates },
            sleeveRight: { ...designConfig.sleeveRight, ...config.panelUpdates },
            collar: {
              ...(designConfig.collar || defaultDesignConfig.collar!),
              generatedColor1: config.collarColor || designConfig.collar?.generatedColor1 || '#0A192F',
              stripes: [
                { id: `cs-preset-1`, color: '#FFFFFF', height: 0.15, yOffset: 0.50 },
                { id: `cs-preset-2`, color: config.stripeUpdates?.color || '#EA580C', height: 0.18, yOffset: 0.72 }
              ]
            },
            trim: {
              collar: {
                ...(designConfig.trim?.collar || { color: '#9b4dff', uploadedUrl: null }),
                color: config.collarColor || designConfig.trim?.collar?.color || '#9b4dff'
              },
              placket: {
                ...(designConfig.trim?.placket || { color: '#9b4dff', uploadedUrl: null }),
                color: config.placketColor || config.collarColor || designConfig.trim?.placket?.color || '#9b4dff'
              },
              sleeveStripe: {
                ...(designConfig.trim?.sleeveStripe || { enabled: false, color: '#171717', uploadedUrl: null, height: 2.0, fillType: 'solid' }),
                ...(config.stripeUpdates || {})
              }
            }
          });
        }}
        onClose={() => setArtboardFillModal(prev => ({ ...prev, isOpen: false }))}
      />
    </div>
  );
};

