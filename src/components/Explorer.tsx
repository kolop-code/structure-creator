import {JSX} from "react";
import {Area} from "../../public/utilities/Area";
// @ts-ignore
import download from "../../public/icons/download.png"

export function Explorer(): JSX.Element {

    return (
        <>
            <p className="explorer__title">Explorer</p>
            <div className="explorer">
                <ul className="explorer__list">
                    {
                        Area.areas.map((area) => (
                            <li className="explorer__item" key={area.name}>
                                <p className="item__name">{area.name}</p>
                                <img src={download} alt="download" width="24" height="24" />
                            </li>
                        ))
                    }
                </ul>
            </div>
        </>
    );
}