import {JSX, useState} from "react";
import {SceneViewer} from "./components/SceneViewer";
import {setMinecraftServerVersion} from "../public/utilities/minecraftRenderer";
import {StructureFilePicker} from "./components/StructureFilePicker";
import {Sidebar} from "./components/Sidebar";

export function App(): JSX.Element {
    const [structureFile, setStructureFile] = useState<File>();

    setMinecraftServerVersion("26.4.1")

    return (
        <>
            <SceneViewer file={structureFile}/>
            <Sidebar onFileSelect={setStructureFile}/>
        </>
    );
}
