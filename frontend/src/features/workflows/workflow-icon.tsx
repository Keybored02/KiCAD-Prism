import {
    Activity, Archive, BadgeCheck, BookOpen, Box, Boxes, Bug, Cable, Calculator, Camera, CircuitBoard, ClipboardCheck, ClipboardList, Code, Coins, Cpu,
    Drill, Factory, Files, FileText, FlaskConical, Gauge, GitCompare, Globe, Grid2x2, Hammer, Image, Layers, Leaf, ListChecks, ListOrdered, MapPin,
    Package, Palette, Printer, QrCode, Radio, Rocket, Route, Ruler, Scissors, Send, ShieldCheck, SprayCan, Table, Tag, Terminal, Thermometer, Truck,
    Upload, Wrench, Zap, type LucideIcon,
} from "lucide-react";

import type { SaveTo, WorkflowDefinition } from "./types";

/** The pictures a workflow can have, by name, and what each one is for. */
export const WORKFLOW_ICONS: Record<string, [label: string, icon: LucideIcon]> = {
    "file-text": ["Document", FileText],
    files: ["Documents", Files],
    "book-open": ["Manual", BookOpen],
    "clipboard-list": ["Checklist", ClipboardList],
    "list-ordered": ["BOM", ListOrdered],
    table: ["Table", Table],
    tag: ["Labels", Tag],
    "qr-code": ["Code to scan", QrCode],
    package: ["Fab package", Package],
    archive: ["Archive", Archive],
    layers: ["Layers", Layers],
    "circuit-board": ["Board", CircuitBoard],
    "grid-2x2": ["Panel", Grid2x2],
    scissors: ["Cut", Scissors],
    drill: ["Drill", Drill],
    "spray-can": ["Paste and stencil", SprayCan],
    "map-pin": ["Positions", MapPin],
    cpu: ["Components", Cpu],
    cable: ["Cables", Cable],
    route: ["Routing", Route],
    wrench: ["Assembly", Wrench],
    hammer: ["Build", Hammer],
    factory: ["Production", Factory],
    boxes: ["Kits", Boxes],
    image: ["Picture", Image],
    camera: ["Render", Camera],
    palette: ["Colors", Palette],
    box: ["3D model", Box],
    ruler: ["Dimensions", Ruler],
    printer: ["Print", Printer],
    globe: ["Web page", Globe],
    "shield-check": ["Design rules", ShieldCheck],
    "list-checks": ["Checks", ListChecks],
    "clipboard-check": ["Inspection", ClipboardCheck],
    "badge-check": ["Approval", BadgeCheck],
    "git-compare": ["Compare", GitCompare],
    bug: ["Debug", Bug],
    "flask-conical": ["Test", FlaskConical],
    gauge: ["Measure", Gauge],
    thermometer: ["Thermal", Thermometer],
    zap: ["Power", Zap],
    activity: ["Signals", Activity],
    radio: ["Radio", Radio],
    calculator: ["Calculation", Calculator],
    coins: ["Cost", Coins],
    leaf: ["Compliance", Leaf],
    code: ["Script", Code],
    terminal: ["Command", Terminal],
    upload: ["Upload", Upload],
    send: ["Send", Send],
    truck: ["Delivery", Truck],
    rocket: ["Release", Rocket],
};

const BY_FOLDER: Record<SaveTo, string> = { design: "file-text", manufacturing: "package", renders: "image" };

/** The icon a workflow has, chosen or not. */
export const iconOf = ({ icon, save_to: saveTo }: Pick<WorkflowDefinition, "icon" | "save_to">): string =>
    (icon in WORKFLOW_ICONS ? icon : BY_FOLDER[saveTo]);

export function WorkflowIcon({ definition, className }: { definition: Pick<WorkflowDefinition, "icon" | "save_to">; className?: string }) {
    const [, Icon] = WORKFLOW_ICONS[iconOf(definition)];
    return <Icon className={className} aria-hidden />;
}
