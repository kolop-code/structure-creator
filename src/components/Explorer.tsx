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
                        areas.map((area, index) => (
                            <li className={selected?.name === area.name ? "explorer__item explorer__item--selected"
                                : "explorer__item"}
                                key={index}
                                onClick={(e) => select_from_explorer(area)}>
                                <input className="item__name" value={area.name}
                                       aria-label="Area name"
                                       type="text"
                                       onClick={(event) => event.stopPropagation()}
                                       onChange={(event) => {
                                           area.rename(event.target.value);
                                           setAreas([...Area.areas]);
                                       }}/>
                                <label className="item__download-container u-center">
                                    <img src={download} alt="download" width="24" height="24"
                                         onClick={e => {
                                             e.stopPropagation();
                                             download_file(area);
                                         }}/>
                                </label>
                            </li>
                        ))
                    }
                </ul>
            </div>
        </>
    );
}
