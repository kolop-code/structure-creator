import {JSX, useEffect, useState} from "react";
import {Area} from "../../public/utilities/Area";
// @ts-ignore
import download from "../../public/icons/download.png"

export function Explorer(): JSX.Element {
    const [areas, setAreas] = useState<Area[]>(Area.areas);
    const [selected, setSelected] = useState<Area | null>(null);

    const download_file = (area: Area) => {
        area.download("nbt");
    }

    const select_from_explorer = (area: Area) => {
        Area.select(area);
    }

    useEffect(() => {
        return Area.subscribe(() => {
            setAreas([...Area.areas]);
            setSelected(Area.selected)
        });
    }, [Area.areas, Area.selected])

    return (
        <>
            <p className="explorer__title">Explorer</p>
            <div className="explorer">
                <ul className="explorer__list">
                    {
                        areas.map((area) => (
                            <li className={selected?.name === area.name ? "explorer__item explorer__item--selected"
                                : "explorer__item"}
                                key={area.name}
                                onClick={(e) => select_from_explorer(area)}>
                                <p className="item__name">{area.name}</p>
                                <div className="item__download-container u-center">
                                    <img src={download} alt="download" width="24" height="24"
                                         onClick={e => download_file(area)}/>
                                </div>
                            </li>
                        ))
                    }
                </ul>
            </div>
        </>
    );
}