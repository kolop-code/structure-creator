import {JSX, useEffect, useState} from "react";
import {Area} from "../../public/utilities/Area";


export function Details(): JSX.Element | null {
    const [areaSize, setAreaSize] = useState<{x: number, y: number, z: number} | null | undefined>(null);

    useEffect(() => {
        return Area.subscribe(() => {
           setAreaSize(Area.selected?.getSize());
        });
    }, [Area.selected]);

    if (areaSize) {
        console.log(areaSize)
        return (
            <div className="details">
                <div className="details__parameter">
                    <p className="details__value">{`X: ${areaSize.x/16}`}</p>
                    <p className="details__value">{`Y: ${areaSize.y/16}`}</p>
                    <p className="details__value">{`Z: ${areaSize.z/16}`}</p>
                </div>
            </div>
        );
    } else {
        return null;
    }
}