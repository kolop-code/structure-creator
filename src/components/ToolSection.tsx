import {JSX, useEffect, useState} from "react";
import {Button} from "./Button";
import {Area} from "../../public/utilities/Area";


export function ToolSection(): JSX.Element {
    const [invisibleBlockMarkersVisible, setInvisibleBlockMarkersVisible] = useState<boolean>(Area.invisibleBlockMarkersVisible);

    useEffect(() => {
        return Area.subscribe(() => {
            setInvisibleBlockMarkersVisible(Area.invisibleBlockMarkersVisible);
        })
    }, [])

    return (
        <div className="tool-section">
            <Button key={1} text="Void from top" onClick={(e) => Area.selected?.changeAirToVoidAirFromTop()}/>
            <Button key={2} text="Void from bottom" onClick={(e) => Area.selected?.changeAirToVoidAirFromBottom()}/>
            <Button key={3} text="Void all" onClick={(e) => Area.selected?.changeAirToVoidAir()}/>
            <Button key={4} text="Air all" onClick={(e) => Area.selected?.changeVoidAirToAir()}/>
            <Button key={5} text={invisibleBlockMarkersVisible ? "Show markers" : "Hide markers"}
                    onClick={(e) => Area.toggleInvisibleBlockMarkers()}/>
        </div>
    );
}