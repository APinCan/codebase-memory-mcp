import type { JSX, ReactNode } from 'react';
import { architectureText as text } from './strings';

/**
 * The first line of every Architecture tab (Overview, Routes, Hotspots, System structure, Behavior),
 * so the five tabs read the same way:
 *
 *   title · one-line note ............................ [Refresh] [3D][Plan] [Fit map]
 *
 * Refresh comes first, so 3D, Plan and Fit map stand in the same place in every tab, with or without it.
 *
 * Below it each tab follows the same order: where you are (Back, Forward, location and scope),
 * then the view options, then the map with its panel.
 */
export default function ArchitectureHeading({ title, note, planar, onPlanar, onFit, refresh }: {
    title: string;
    /** One line, cut with "…" when the window is narrow; the full text stays in the tooltip. */
    note?: string;
    /** true: the map is seen from above (Plan); false: 3D. */
    planar: boolean;
    onPlanar: (planar: boolean) => void;
    /** Brings the camera back to the whole map. */
    onFit: () => void;
    /** The tab's Refresh button (a RefreshControl), when the tab has one. */
    refresh?: ReactNode;
}): JSX.Element {
    return <header className="arch-tab-heading">
        <div className="arch-tab-title"><h2 title={title}>{title}</h2>{note && <p title={note}>{note}</p>}</div>
        <div className="arch-tab-actions">
            {refresh}
            <div className="arch-tab-camera" role="group" aria-label={text.mapCamera}>
                <button aria-pressed={!planar} onClick={() => onPlanar(false)}>3D</button>
                <button aria-pressed={planar} onClick={() => onPlanar(true)}>Plan</button>
            </div>
            <button onClick={onFit}>{text.fitMap}</button>
        </div>
    </header>;
}
