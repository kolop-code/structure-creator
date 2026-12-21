import React, {JSX} from "react";

interface Props {
    text?: string;
    onClick?: (e: React.MouseEvent) => void;
}

export function Button({text, onClick}: Props): JSX.Element {

    return (
        <button className="button" onClick={e => {
            if (onClick) onClick(e)
        }}>{text}</button>
    );
}