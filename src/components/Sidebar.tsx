import {JSX, useState} from "react";
import {StructureFilePicker} from "./StructureFilePicker";
import {Explorer} from "./Explorer";
import {ToolSection} from "./ToolSection";


export function Sidebar({onFileSelect}: { onFileSelect: (file: File) => void }): JSX.Element {

    const left_arrow = "‹";
    const right_arrow = "›";

    const [open, setOpen] = useState(true);

    return (
        <div className={open ? "sidebar" : "sidebar sidebar--close"}>
            <div className="sidebar__container">
                <StructureFilePicker onFileSelect={onFileSelect}/>
                <Explorer/>
                <ToolSection/>
            </div>
            <button className="sidebar__hide-button"
                    onClick={e => setOpen(!open)}
            >
                {open ? left_arrow : right_arrow}
            </button>
        </div>
    );
}