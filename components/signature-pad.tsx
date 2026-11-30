/**
 * Signature pad (Phase 3).
 *
 * Drawn with react-native-svg + PanResponder — no new native deps.
 * Strokes are captured as SVG path data ("M x y L x y ..."), which is
 * exactly what jobSignatures.capture expects as `signatureData`
 * (SVG path/markup, NOT a PNG). The saved signature renders back with
 * the same <Path>, so what the customer signed is what the job shows.
 */
import { useRef, useState, useCallback } from "react";
import { View, Text, Pressable, PanResponder, type GestureResponderEvent } from "react-native";
import Svg, { Path } from "react-native-svg";

export interface StrokePoint {
  x: number;
  y: number;
}

export type Stroke = StrokePoint[];

/** Convert strokes to a single SVG path `d` string. */
export function strokesToPath(strokes: Stroke[]): string {
  return strokes
    .filter((s) => s.length > 0)
    .map((s) => {
      const [first, ...rest] = s;
      const moves = rest.map((p) => `L ${round(p.x)} ${round(p.y)}`).join(" ");
      return `M ${round(first.x)} ${round(first.y)}${moves ? ` ${moves}` : ""}`;
    })
    .join(" ");
}

function round(n: number): number {
  return Math.round(n * 10) / 10;
}

interface SignaturePadProps {
  onSave: (pathData: string) => void;
  saving?: boolean;
}

export function SignaturePad({ onSave, saving }: SignaturePadProps) {
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const currentStroke = useRef<Stroke>([]);
  const [, setTick] = useState(0);

  const addPoint = useCallback((event: GestureResponderEvent) => {
    const { locationX, locationY } = event.nativeEvent;
    currentStroke.current = [
      ...currentStroke.current,
      { x: locationX, y: locationY },
    ];
    // Re-render so the in-progress stroke is visible while drawing.
    setTick((t) => t + 1);
  }, []);

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: (event) => {
        currentStroke.current = [];
        addPoint(event);
      },
      onPanResponderMove: (event) => addPoint(event),
      onPanResponderRelease: () => {
        // Snapshot the stroke BEFORE clearing the ref: setStrokes' updater
        // runs after this handler returns, so reading currentStroke.current
        // inside it would see the already-cleared [] and commit an empty
        // stroke — the drawing vanished on finger lift and Save sent "".
        const finished = currentStroke.current;
        currentStroke.current = [];
        if (finished.length > 0) {
          setStrokes((prev) => [...prev, finished]);
        }
      },
      onPanResponderTerminate: () => {
        const finished = currentStroke.current;
        currentStroke.current = [];
        if (finished.length > 0) {
          setStrokes((prev) => [...prev, finished]);
        }
      },
    })
  ).current;

  const allStrokes: Stroke[] =
    currentStroke.current.length > 0 ? [...strokes, currentStroke.current] : strokes;
  const pathData = strokesToPath(allStrokes);
  const isEmpty = allStrokes.length === 0;

  return (
    <View>
      <View
        {...panResponder.panHandlers}
        className="rounded-xl border border-border bg-white overflow-hidden"
        style={{ height: 180 }}
      >
        <Svg width="100%" height="100%">
          {pathData ? (
            <Path d={pathData} stroke="#111827" strokeWidth={2.5} fill="none" strokeLinecap="round" />
          ) : null}
        </Svg>
        {isEmpty && (
          <View className="absolute inset-0 items-center justify-center" pointerEvents="none">
            <Text className="text-sm text-muted">Sign here with your finger</Text>
          </View>
        )}
      </View>
      <View className="flex-row gap-2 mt-3">
        <Pressable
          onPress={() => {
            currentStroke.current = [];
            setStrokes([]);
          }}
          disabled={isEmpty}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="flex-1 bg-surface border border-border py-3 rounded-xl items-center"
        >
          <Text className="text-foreground font-semibold">Clear</Text>
        </Pressable>
        <Pressable
          onPress={() => onSave(pathData)}
          disabled={isEmpty || saving}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="flex-1 bg-primary py-3 rounded-xl items-center"
        >
          <Text className="text-white font-semibold">
            {saving ? "Saving…" : "Save Signature"}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

interface SavedSignatureProps {
  pathData: string;
  signerName: string;
  signedAt?: string | Date | null;
}

/** Render a captured signature exactly as signed. */
export function SavedSignature({ pathData, signerName, signedAt }: SavedSignatureProps) {
  return (
    <View>
      <View className="rounded-xl border border-border bg-white overflow-hidden" style={{ height: 120 }}>
        <Svg width="100%" height="100%" viewBox="0 0 300 120" preserveAspectRatio="xMidYMid meet">
          <Path d={pathData} stroke="#111827" strokeWidth={2.5} fill="none" strokeLinecap="round" />
        </Svg>
      </View>
      <Text className="text-sm text-foreground font-medium mt-2">{signerName}</Text>
      {signedAt && (
        <Text className="text-xs text-muted mt-1">
          Signed {new Date(signedAt).toLocaleString()}
        </Text>
      )}
    </View>
  );
}
